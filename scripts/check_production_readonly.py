"""Read-only production inventory/backup, using only its explicit private config.

No migration, account operation, merge, DELETE, UPDATE, GRANT or schema changes.
"""
import argparse
from pathlib import Path

import psycopg
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict,make_conninfo
from dotenv import dotenv_values

ROOT=Path(__file__).resolve().parents[1]
PRODUCTION_REF='gpzrzmdjcpzhndvqreqa'
from schema_tables import tables_for_version
from snapshots import save_snapshot, snapshot_query


def connection():
    values=dotenv_values(ROOT/'backend/.env.production.local')
    if values.get('PRODUCTION_PROJECT_REF')!=PRODUCTION_REF:raise ValueError('Projeto de produção não confirmado.')
    url=values.get('PRODUCTION_DATABASE_URL') or ''
    if not url:raise ValueError('Falta guardar PRODUCTION_DATABASE_URL no ficheiro privado.')
    options=conninfo_to_dict(url)
    host,user=options.get('host',''),options.get('user','')
    direct=host==f'db.{PRODUCTION_REF}.supabase.co' and user=='postgres'
    pooled=host.endswith('.pooler.supabase.com') and user==f'postgres.{PRODUCTION_REF}'
    if not (direct or pooled) or options.get('dbname')!='postgres':raise ValueError('Ligação não corresponde inequivocamente à produção confirmada.')
    ssl=options.get('sslmode') if options.get('sslmode') in ('verify-ca','verify-full') else 'require'
    return make_conninfo(url,sslmode=ssl,connect_timeout=10,options='-c default_transaction_read_only=on')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--backup',action='store_true',help='Save a consistent private snapshot; never changes remote data.')
    args=parser.parse_args()
    with psycopg.connect(connection(),prepare_threshold=None) as conn:
        conn.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
        assert conn.execute('SHOW transaction_read_only').fetchone()[0]=='on'
        version=conn.execute("SELECT obj_description('roadmesh'::regnamespace,'pg_namespace')").fetchone()[0]
        tables=tables_for_version(version)
        actual={r[0] for r in conn.execute("SELECT tablename FROM pg_tables WHERE schemaname='roadmesh'")}
        if actual!=set(tables):raise ValueError('Lista de tabelas inesperada; backup incompleto recusado.')
        if args.backup:
            raw, total = conn.execute(snapshot_query(tables)).fetchone()
        else:
            counts = sql.SQL(' UNION ALL ').join(
                sql.SQL('SELECT count(*) FROM {}').format(sql.Identifier('roadmesh', name)) for name in tables
            )
            total = sum(row[0] for row in conn.execute(counts))
        print(f'Produção consultada apenas em leitura. {len(tables)} tabelas, {total} registos.')
        if args.backup:
            path = save_snapshot(ROOT, 'production-readonly-', raw)
            print('Snapshot privado guardado em '+str(path.parent.relative_to(ROOT)))
    return 0


if __name__=='__main__':
    try:raise SystemExit(main())
    except ValueError as error:
        print(str(error));raise SystemExit(2) from None
    except Exception as error:
        print('Consulta de leitura não concluída: '+type(error).__name__+'. Credenciais omitidas.')
        raise SystemExit(1) from None
