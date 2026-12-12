"""Generate and save consistent snapshots after the caller validates the database and table inventory."""
import hashlib
from datetime import datetime, timezone

from psycopg import sql


def snapshot_query(tables):
    pairs = []
    for name in tables:
        rows = sql.SQL("(SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM {} t)").format(
            sql.Identifier('roadmesh', name))
        pairs.extend([sql.Literal(name), rows])
    return sql.SQL("""WITH snapshot AS (SELECT jsonb_build_object({}) AS tables)
        SELECT jsonb_build_object('format','roadmesh-snapshot-v1','created_at',clock_timestamp(),
            'timezone',current_setting('TimeZone'),'schema_version',obj_description('roadmesh'::regnamespace,'pg_namespace'),
            'counts',(SELECT jsonb_object_agg(key,jsonb_array_length(value)) FROM jsonb_each(tables)),
            'tables',tables)::text AS raw,
            (SELECT sum(jsonb_array_length(value)) FROM jsonb_each(tables)) AS total FROM snapshot""").format(sql.SQL(',').join(pairs))


def save_snapshot(root, prefix, raw):
    folder = root / '.demo/backups' / (prefix + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
    folder.mkdir(mode=0o700)
    path = folder / 'snapshot.json'
    payload = (raw + '\n').encode('utf-8')
    path.write_bytes(payload)
    path.chmod(0o600)
    proof = folder / 'SHA256.txt'
    proof.write_text(hashlib.sha256(payload).hexdigest() + '  snapshot.json\n')
    proof.chmod(0o600)
    return path
