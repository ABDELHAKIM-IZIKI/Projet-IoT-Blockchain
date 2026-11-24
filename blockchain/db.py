from contextlib import contextmanager
from psycopg2.pool import ThreadedConnectionPool
import config

_pool = ThreadedConnectionPool(1, 5, config.DB_DSN)


@contextmanager
def cursor():
    """One DB transaction: commit on success, rollback on exception."""
    conn = _pool.getconn()
    try:
        with conn.cursor() as cur:
            yield cur
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        _pool.putconn(conn)
