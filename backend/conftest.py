import atexit
import os
import shutil
import tempfile
from pathlib import Path

# Point the store at a throwaway database before app.main is imported, so the
# test suite never reads from or writes to the real application database. This
# runs at conftest import time, which precedes collection of the test modules.
_TEST_DB_DIR = tempfile.mkdtemp(prefix="pm-test-db-")
os.environ["KANBAN_DB_PATH"] = str(Path(_TEST_DB_DIR) / "kanban.db")

atexit.register(shutil.rmtree, _TEST_DB_DIR, ignore_errors=True)
