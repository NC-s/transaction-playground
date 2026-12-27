"""Run a private, disposable PostgreSQL cluster with two real psql sessions.

Uses a private Unix socket by default or a password-protected IPv4 loopback
listener with --loopback. No existing PostgreSQL instance is used.
Requires Python 3.9+, initdb, pg_ctl and psql from the same PostgreSQL install.
"""
import argparse
import contextlib
import secrets
import socket
import os
from pathlib import Path
from queue import Queue
import shutil
import subprocess
import tempfile
from threading import Thread
from time import monotonic


class Session:
    """Send a statement without waiting, then drain up to an explicit marker."""

    def __init__(self, env):
        self.env = env
        self.p = subprocess.Popen(
            ["psql", "-X", "-qAt", "-w", "-v", "VERBOSITY=verbose"],
            env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, text=True, bufsize=1)
        self.lines = Queue()
        self.reader = Thread(target=self.read, daemon=True)
        self.reader.start()
        self.pid = int(self.query("SELECT pg_backend_pid();"))

    def read(self):
        for line in self.p.stdout:
            self.lines.put(line.rstrip())

    def send(self, sql):
        self.p.stdin.write(sql + "\n\\echo __FINISHED__\n")
        self.p.stdin.flush()

    def receive(self, error=None):
        output = []
        while True:
            line = self.lines.get(timeout=10)
            if line == "__FINISHED__":
                break
            output.append(line)
        text = "\n".join(output)
        if error:
            assert error in text, text
        elif "ERROR:" in text or "FATAL:" in text:
            raise AssertionError(text)
        return text

    def query(self, sql, error=None):
        self.send(sql)
        return self.receive(error)

    def wait_for_block(self, other):
        deadline = monotonic() + 3
        while monotonic() < deadline:
            if self.query(f"SELECT pg_backend_pid() = ANY(pg_blocking_pids({other.pid}));") == "t":
                return
        raise AssertionError("Expected a real blocked statement")

    def close(self):
        self.p.stdin.close()
        try:
            self.p.wait(timeout=3)
        except subprocess.TimeoutExpired:
            self.p.kill()
            self.p.wait()
        self.p.stdout.close()


@contextlib.contextmanager
def cluster(loopback=False):
    if not __debug__:
        raise RuntimeError("Run Python without -O to keep assertions active")
    for name in ("initdb", "pg_ctl", "psql"):
        if not shutil.which(name):
            raise SystemExit(f"Add PostgreSQL bin to PATH first. Missing {name}.")
    if os.geteuid() == 0:
        raise SystemExit("Run as a non-root user")
    with tempfile.TemporaryDirectory(prefix="txlab-") as folder:
        data = Path(folder) / "data"
        env = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
        env.update(PGHOST=folder, PGUSER="lab", PGDATABASE="postgres", PGPORT="54465",
                   LC_ALL="C", PGCONNECT_TIMEOUT="4")
        def run(*args):
            subprocess.run(args, env=env, check=True, stdout=subprocess.DEVNULL)
        init = ["initdb", "-U", "lab", "-D", data, "--no-locale", "-E", "UTF8"]
        if loopback:
            env["PGHOST"] = "127.0.0.1"
            with socket.socket(socket.AF_INET) as sock:
                sock.bind(("127.0.0.1", 0))
                env["PGPORT"] = str(sock.getsockname()[1])
            password = Path(folder) / "login"
            env["PGPASSWORD"] = secrets.token_hex(32)
            password.write_text(env["PGPASSWORD"] + "\n")
            init += ["--auth-host=scram-sha-256", "--auth-local=reject", "--pwfile", password]
        else:
            init += ["--auth-local=trust", "--auth-host=reject"]
        run(*init)
        with (data / "postgresql.conf").open("a") as out:
            # Only private Unix socket by default, only loopback with --loopback.
            host = "127.0.0.1" if loopback else ""
            sockdir = "" if loopback else folder.replace("'", "''")
            out.write(f"\nlisten_addresses = '{host}'\nport = {env['PGPORT']}\n")
            out.write(f"unix_socket_directories = '{sockdir}'\n")
            out.write("deadlock_timeout = '200ms'\nstatement_timeout = '6s'\n")
        log = Path(folder) / "server.log"
        try:
            run("pg_ctl", "-D", data, "-l", log, "-w", "start")
        except subprocess.CalledProcessError:
            if log.exists():
                print(log.read_text())
            raise
        try:
            with contextlib.ExitStack() as stack:
                a = stack.enter_context(contextlib.closing(Session(env)))
                b = stack.enter_context(contextlib.closing(Session(env)))
                assert a.pid != b.pid
                yield a, b
        finally:
            run("pg_ctl", "-D", data, "-m", "immediate", "-w", "stop")


COND = "UPDATE stock SET qty=qty-1,version=version+1 WHERE lot=7 AND qty>0 RETURNING qty;"
READ = "SELECT qty,version FROM stock WHERE lot=7"
CLAIM = """INSERT INTO requests(account,key,fare) VALUES(42,'REQ-01','Standard')
           ON CONFLICT DO NOTHING RETURNING key;"""
RESET = """TRUNCATE stock,receipts,requests;
           INSERT INTO stock VALUES(7,1,0),(8,1,0);"""


def sales(a, b):
    for mode in ("unsafe", "version", "lock", "atomic", "rollback", "decline"):
        a.query(RESET + "BEGIN;")
        b.query("BEGIN;")
        if mode == "lock":
            assert a.query(READ + " FOR UPDATE;") == "1|0"
            b.send(READ + " FOR UPDATE;")
            a.wait_for_block(b)
        elif mode in ("unsafe", "version"):
            assert a.query(READ + ";") == b.query(READ + ";") == "1|0"
        update = {
            "unsafe": "UPDATE stock SET qty=0,version=version+1 WHERE lot=7 RETURNING qty;",
            "version": COND.replace("AND qty>0", "AND version=0 AND qty>0")
        }.get(mode, COND)
        assert a.query(update) == "0"
        if mode != "lock":
            b.send(update)
            a.wait_for_block(b)
        a.query("INSERT INTO receipts VALUES('A','REQ-01',7);")
        if mode == "rollback":
            a.query("SELECT 1/0;", "22012")
        # A decline is a local decision to roll back, not an external charge.
        a.query("ROLLBACK;" if mode in ("rollback", "decline") else "COMMIT;")
        result = b.receive()
        if result == "0":
            b.query("INSERT INTO receipts VALUES('B','REQ-02',7); COMMIT;")
        else:
            assert result == ("0|1" if mode == "lock" else ""), result
            b.query("ROLLBACK;")
        sold = a.query("SELECT string_agg(id,',' ORDER BY id) FROM receipts;")
        expected = "A,B" if mode == "unsafe" else "B" if mode in ("rollback", "decline") else "A"
        assert sold == expected, (mode, sold)
        assert a.query(READ + ";") == ("0|2" if mode == "unsafe" else "0|1")
        print("PASS", mode, "receipts", sold)


def retries(a, b):
    saved = "SELECT account,key,fare,receipt FROM requests ORDER BY account,key;"
    next_claim = CLAIM.replace("REQ-01", "REQ-02")
    for mode in ("match", "mismatch", "takeover", "newkey"):
        a.query(RESET + "BEGIN;")
        b.query("BEGIN;")
        assert a.query(CLAIM) == "REQ-01"
        assert a.query(COND) == "0"
        if mode == "newkey":
            assert b.query(next_claim) == "REQ-02"
            b.send(COND)
        else:
            b.send(CLAIM.replace("Standard", "Student") if mode == "mismatch" else CLAIM)
        a.wait_for_block(b)
        if mode == "takeover":
            a.query("ROLLBACK;")
            assert b.receive() == "REQ-01"
            assert b.query(COND) == "0"
            b.query("UPDATE requests SET receipt='R-102' WHERE account=42 AND key='REQ-01'; COMMIT;")
        else:
            a.query("UPDATE requests SET receipt='R-101' WHERE account=42 AND key='REQ-01'; COMMIT;")
            assert b.receive() == ""
            if mode == "newkey":
                # B owns REQ-02 but its conditional stock update matched nothing.
                assert b.query(saved) == "42|REQ-01|Standard|R-101\n42|REQ-02|Standard|"
                b.query("ROLLBACK;")
            else:
                fare = "Student" if mode == "mismatch" else "Standard"
                result = b.query("SELECT fare='" + fare + "',receipt FROM requests WHERE account=42 AND key='REQ-01';")
                assert result == ("f|R-101" if mode == "mismatch" else "t|R-101")
                b.query("COMMIT;" if mode == "match" else "ROLLBACK;")
        expected = "42|REQ-01|Standard|" + ("R-102" if mode == "takeover" else "R-101")
        # Include rows with NULL receipts. A stranded claim must fail this test.
        assert a.query(saved) == b.query(saved) == expected
        if mode == "newkey":
            assert a.query("BEGIN;" + next_claim) == "REQ-02"
            a.query("ROLLBACK;")
            assert b.query(saved) == expected
        assert a.query(READ + ";") == "0|1"
        print("PASS", mode, "two overlapping requests")


def isolation(a, b):
    for level in ("READ COMMITTED", "REPEATABLE READ", "SERIALIZABLE"):
        a.query(RESET)
        sql = "BEGIN ISOLATION LEVEL " + level + ";"
        assert b.query(sql + READ + ";") == "1|0"
        assert a.query(sql + COND + "INSERT INTO receipts VALUES('R-101','REQ-01',7); COMMIT;") == "0"
        if level == "READ COMMITTED":
            assert b.query(READ + ";") == "0|1"
        else:
            assert b.query(READ + ";") == "1|0"
            b.query(COND, "40001")
            assert b.query("ROLLBACK;" + sql + READ + ";") == "0|1"
        assert b.query(COND) == ""
        b.query("ROLLBACK;")
        assert b.query("SELECT id,req_key FROM receipts WHERE lot=7;") == "R-101|REQ-01"
        assert a.query(READ + ";") == b.query(READ + ";") == "0|1"
        print("PASS", level, "second read and conditional update")


def write_skew(a, b):
    count = "SELECT count(*) FROM roster WHERE on_duty;"
    rows = "SELECT person,on_duty FROM roster ORDER BY person;"
    for level in ("REPEATABLE READ", "SERIALIZABLE"):
        a.query("TRUNCATE roster; INSERT INTO roster VALUES('A',true),('B',true);")
        begin = "BEGIN ISOLATION LEVEL " + level + ";"
        for session in (a, b):
            assert session.query(begin + count) == "2"
        for session, person in ((a, "A"), (b, "B")):
            update = f"UPDATE roster SET on_duty=false WHERE person='{person}' RETURNING person;"
            assert session.query(update) == person
            assert session.query(count) == "1"
        a.query("COMMIT;")
        if level == "SERIALIZABLE":
            b.query("COMMIT;", "40001")
            assert a.query(rows) == "A|f\nB|t"
            # Restart the entire decision. The last person must stay on duty.
            remaining = int(b.query(begin + count))
            assert remaining == 1
            if remaining > 1:
                b.query(update)
            b.query("COMMIT;")
            expected = "A|f\nB|t"
        else:
            b.query("COMMIT;")
            expected = "A|f\nB|f"
        assert a.query(rows) == b.query(rows) == expected
        print("PASS", level, "write skew, remaining on duty", a.query(count))


def deadlock(a, b):
    lock7 = READ + " FOR UPDATE;"
    lock8 = lock7.replace("lot=7", "lot=8")
    a.query(RESET + "BEGIN;" + lock7)
    b.query("BEGIN;" + lock8)
    a.send(lock8)
    b.wait_for_block(a)
    b.send(lock7)
    # Either participant can be selected as victim, so inspect both.
    victims = []
    for sess in (a, b):
        try:
            assert sess.receive() == "1|0"
        except AssertionError as err:
            if "40P01" not in str(err):
                raise
            victims.append(sess)
    assert len(victims) == 1
    for sess in (a, b):
        sess.query("ROLLBACK;" if sess in victims else "COMMIT;")
    v = victims[0]
    assert v.query("BEGIN;" + lock7 + lock8 + "COMMIT;") == "1|0\n1|0"
    a.query("BEGIN;" + lock7)
    b.send("BEGIN;" + lock7)
    a.wait_for_block(b)
    a.query(lock8 + "COMMIT;")
    assert b.receive() == "1|0"
    assert b.query(lock8 + "COMMIT;") == "1|0"
    print("PASS deadlock, one victim, recovery and ordered row acquisition")


REFUND_SCAN = """INSERT INTO refund_jobs(charge,amount,key)
              SELECT charge,amount,refund_key FROM intents i
              WHERE charge IS NOT NULL AND amount>0 AND sale_status='cancelled'
                AND NOT EXISTS (SELECT 1 FROM sale_receipts r WHERE r.order_id=i.id)
              ON CONFLICT (charge) DO NOTHING RETURNING charge;"""

def recover_payment(a, b):
    """Lose a worker after rollback, race its replacement and retry a lost reply.

    A separate table stands in for the provider ledger. A real PostgreSQL
    session disconnect tests persistence. There is no payment API here.
    """
    a.query(RESET + """
        CREATE TABLE intents(
          id text PRIMARY KEY, charge text UNIQUE, amount integer NOT NULL,
          refund_key text UNIQUE NOT NULL, sale_status text NOT NULL);
        CREATE TABLE sale_receipts(order_id text PRIMARY KEY REFERENCES intents(id));
        CREATE TABLE refund_jobs(
          charge text PRIMARY KEY, amount integer NOT NULL, key text UNIQUE NOT NULL, refund text);
        CREATE TABLE provider_refunds(
          key text PRIMARY KEY, charge text NOT NULL, amount integer NOT NULL, refund text UNIQUE);
        INSERT INTO intents VALUES
          ('O-42','CH-42',40,'RF-42','pending'),
          ('O-43','CH-43',40,'RF-43','sold'),
          ('O-44',NULL,40,'RF-44','cancelled'),
          ('O-45','CH-45',40,'RF-45','pending'),
          ('O-46','CH-46',40,'RF-46','cancelled');
        INSERT INTO sale_receipts VALUES ('O-43'),('O-46');
    """)
    scan = REFUND_SCAN
    # Unpaid, live, sold and conflicting receipt records are all excluded.
    assert b.query(scan) == ""
    # The saved charge is already committed. Simulate a failed stock update.
    with contextlib.closing(Session(a.env)) as failed:
        assert failed.query("BEGIN;" + COND) == "0"
        failed.query("SELECT 1/0;", "22012")
        failed.query("ROLLBACK;")
        assert b.query(scan) == ""
        # Persist the decision before the worker exits. Absence of a receipt
        # is insufficient evidence to refund an active buyer.
        assert failed.query("UPDATE intents SET sale_status='cancelled' WHERE id='O-42' RETURNING charge;") == "CH-42"
        failed_pid = failed.pid
    assert a.query(READ + ";") == "1|0"
    assert a.query("SELECT count(*) FROM refund_jobs;") == "0"
    print("PASS recovery requires a cancelled, charged order without a receipt")
    # Both recovery scans see the saved intent before the first job commits.
    with contextlib.closing(Session(a.env)) as restarted:
        assert restarted.pid != failed_pid
        assert restarted.query("BEGIN;" + scan) == "CH-42"
        b.send(scan)
        restarted.wait_for_block(b)
        restarted.query("COMMIT;")
        assert b.receive() == ""
    assert a.query("SELECT * FROM refund_jobs;") == "CH-42|40|RF-42|"
    print("PASS disconnected worker, competing recovery scans and one refund job")

    # Commit the first provider response while discarding the caller's reply.
    send = """INSERT INTO provider_refunds
              SELECT key, charge, amount, 'RFND-1' FROM refund_jobs WHERE charge='CH-42'
              ON CONFLICT (key) DO NOTHING RETURNING refund;"""
    with contextlib.closing(Session(a.env)) as lost:
        assert lost.query(send) == "RFND-1"
    assert a.query(send) == ""
    assert b.query("SELECT count(*), sum(amount) FROM provider_refunds;") == "1|40"
    print("PASS disconnected sender and idempotent redelivery after lost reply")

    close = """UPDATE refund_jobs j SET refund=p.refund FROM provider_refunds p, intents i
               WHERE j.key=p.key AND j.charge=p.charge AND j.amount=p.amount
                 AND i.refund_key=j.key AND i.charge=j.charge AND i.amount=j.amount
                 AND i.sale_status='cancelled' AND p.refund IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM sale_receipts r WHERE r.order_id=i.id)
                 AND j.refund IS NULL RETURNING j.refund;"""
    for mutation in (
        "UPDATE provider_refunds SET amount=30;",
        "UPDATE provider_refunds SET charge='CH-91';",
        "UPDATE provider_refunds SET key='RF-99';",
        "UPDATE intents SET amount=41 WHERE id='O-42';",
        "INSERT INTO sale_receipts VALUES ('O-42');",
    ):
        assert a.query("BEGIN;" + mutation + close) == ""
        a.query("ROLLBACK;")
    assert b.query("SELECT count(*) FROM refund_jobs WHERE refund IS NULL;") == "1"
    print("PASS inconsistent amount, charge, key, intent or receipt prevents reconciliation")

    # The second reconciler blocks and rechecks the unfinished predicate.
    assert a.query("BEGIN;" + close) == "RFND-1"
    b.send(close)
    a.wait_for_block(b)
    a.query("COMMIT;")
    assert b.receive() == ""
    assert a.query(close) == ""
    assert b.query("SELECT * FROM refund_jobs;") == "CH-42|40|RF-42|RFND-1"
    assert a.query(scan) == ""
    assert b.query(READ + ";") == "1|0"
    print("PASS two reconcilers close the matching job once and a rescan creates no job")


def resolve_interrupted_order(a, b):
    """A paid, pending order after rollback has two possible terminal outcomes.

    The decisions table models final records from the order service. All
    writers of terminal outcomes must first claim this same pending intent.
    A missing receipt, the age of a charge and the crash are never authority.
    """
    a.query(RESET + """
        TRUNCATE sale_receipts, intents, refund_jobs, provider_refunds;
        CREATE TABLE decisions(
          order_id text PRIMARY KEY, charge text NOT NULL, amount integer NOT NULL,
          outcome text NOT NULL CHECK(outcome IN ('sold','cancelled')));
        INSERT INTO intents VALUES ('O-42','CH-42',40,'RF-42','pending');
    """)
    cancel = """UPDATE intents i SET sale_status='cancelled'
                FROM decisions d
                WHERE i.id='O-42' AND i.sale_status='pending'
                  AND d.order_id=i.id AND d.charge=i.charge AND d.amount=i.amount
                  AND d.outcome='cancelled'
                  AND NOT EXISTS (SELECT 1 FROM sale_receipts r WHERE r.order_id=i.id)
                RETURNING i.charge;"""
    sell = """UPDATE intents SET sale_status='sold'
              WHERE id='O-42' AND sale_status='pending' RETURNING id;"""
    with contextlib.closing(Session(a.env)) as interrupted:
        assert interrupted.query("BEGIN;" + COND) == "0"
        interrupted.query("ROLLBACK;")
        # Exit before there is any final cancellation record.
    assert b.query(READ + ";") == "1|0"
    assert b.query(cancel + REFUND_SCAN) == ""
    assert b.query("SELECT sale_status FROM intents;") == "pending"
    assert b.query("SELECT count(*) FROM refund_jobs;") == "0"
    print("PASS disconnect before cancellation leaves the charge pending without a refund")

    for record in ("'O-42','CH-42',40,'sold'", "'O-99','CH-42',40,'cancelled'",
                   "'O-42','CH-99',40,'cancelled'", "'O-42','CH-42',39,'cancelled'"):
        assert a.query(f"BEGIN; INSERT INTO decisions VALUES ({record});" + cancel + REFUND_SCAN) == ""
        a.query("ROLLBACK;")
    terminal = "INSERT INTO decisions VALUES ('O-42','CH-42',40,'cancelled');"
    assert a.query("BEGIN; INSERT INTO sale_receipts VALUES ('O-42');" + terminal + cancel + REFUND_SCAN) == ""
    a.query("ROLLBACK;")
    print("PASS a sale receipt or a mismatched order decision prevents cancellation")

    # A different worker can finish the sale while the replacement is checking.
    # A stale cancellation delivery must recheck the pending predicate after waiting.
    assert a.query("BEGIN;" + sell + COND) == "O-42\n0"
    a.query("INSERT INTO sale_receipts VALUES ('O-42');")
    b.query(terminal)  # A cancellation message arrives while the sale holds the lock.
    b.send(cancel)
    a.wait_for_block(b)
    a.query("COMMIT;")
    assert b.receive() == ""
    assert b.query(REFUND_SCAN) == ""
    assert a.query("SELECT sale_status FROM intents; SELECT count(*) FROM sale_receipts;") == "sold\n1"
    assert a.query("SELECT count(*) FROM refund_jobs;") == "0"
    print("PASS a committed sale wins the row lock and a stale cancellation queues nothing")

    # Restore the pending fixture for the opposite outcome. The order service
    # confirms cancellation. Save it and the unique job in one transaction.
    a.query(RESET + """TRUNCATE sale_receipts, intents, decisions;
                       INSERT INTO intents VALUES ('O-42','CH-42',40,'RF-42','pending');""")
    a.query(terminal)
    assert a.query("BEGIN;" + cancel + REFUND_SCAN) == "CH-42\nCH-42"
    a.query("ROLLBACK;")
    assert b.query("SELECT sale_status FROM intents; SELECT count(*) FROM refund_jobs;") == "pending\n0"
    assert a.query("BEGIN;" + cancel + REFUND_SCAN) == "CH-42\nCH-42"
    b.send(sell)
    a.wait_for_block(b)
    a.query("COMMIT;")
    assert b.receive() == ""
    assert b.query(cancel + REFUND_SCAN) == ""
    assert b.query("SELECT * FROM refund_jobs;") == "CH-42|40|RF-42|"
    assert b.query("SELECT sale_status FROM intents; SELECT count(*) FROM sale_receipts;") == "cancelled\n0"
    assert b.query(READ + ";") == "1|0"
    print("PASS a matching cancellation and one job commit together and block a late sale")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--loopback", action="store_true", help="use a local random port and SCRAM")
    with cluster(parser.parse_args().loopback) as (a, b):
        print("PostgreSQL", a.query("SHOW server_version;"))
        a.query("""
          CREATE TABLE roster(person text PRIMARY KEY, on_duty boolean NOT NULL);
          CREATE TABLE stock(lot int PRIMARY KEY, qty int NOT NULL, version int NOT NULL);
          CREATE TABLE receipts(id text PRIMARY KEY, req_key text UNIQUE, lot int);
          CREATE TABLE requests(account int, key text, fare text, receipt text, UNIQUE(account,key));
          """)
        sales(a, b)
        retries(a, b)
        isolation(a, b)
        write_skew(a, b)
        deadlock(a, b)
        recover_payment(a, b)
        resolve_interrupted_order(a, b)
