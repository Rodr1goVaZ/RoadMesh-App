"""Consistent private backup of a supported RoadMesh schema from confirmed staging."""
import psycopg

from check_staging_connection import ROOT, staging_connection
from schema_tables import tables_for_version
from snapshots import save_snapshot, snapshot_query


def main():
    with psycopg.connect(staging_connection(),prepare_threshold=None) as conn:
        conn.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
        actual={r[0] for r in conn.execute("SELECT tablename FROM pg_tables WHERE schemaname='roadmesh'")}
        version=conn.execute("SELECT obj_description('roadmesh'::regnamespace,'pg_namespace')").fetchone()[0]
        tables=tables_for_version(version)
        if actual!=set(tables):raise ValueError('Unexpected schema: incomplete backup refused')
        raw = conn.execute(snapshot_query(tables)).fetchone()[0]
    path = save_snapshot(ROOT, 'staging-', raw)
    print('Snapshot consistente guardado em privado em '+str(path.parent.relative_to(ROOT)))
    return path


if __name__=='__main__':
    try:main()
    except Exception as error:
        print('Backup não concluído: '+type(error).__name__+'. Credenciais e dados omitidos.')
        raise SystemExit(1) from None
