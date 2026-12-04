# Automatic PostgreSQL failover

The local controller and HAProxy have been prepared for two PostgreSQL 18 instances under one service owner. The existing Pedagoclick server remains on `127.0.0.1:5432` until a privileged maintenance cutover. It is managed by `postgresql@18-main.service` and stores its data at `/var/lib/postgresql/18/main`. The current standby runs as the application operator. The controller checks ownership before stopping either node, and requires exclusive control of both managed instances. This session cannot elevate to manage the system service.

## Rehearse against a physical backup

Run from the project root as the regular project user. Supply the HAProxy executable and a verified PostgreSQL 18 physical base backup.

```bash
server/scripts/database/failover/rehearse.sh /path/to/haproxy /path/to/physical-backup
```

The drill starts private instances on ports 55491 and 55492 with a lab gateway on 55493. The backend uses loopback TCP. PostgreSQL tools use the gateway's private Unix socket, which follows the same writable server. The drill takes the standby offline, writes through the primary, then stops the primary to exercise promotion. The controller rewinds or rebuilds the original server and follows the promoted server. The drill also compares warehouse data, streams WAL from the new timeline, verifies an independent backup, and injects a failed fence. The evidence directory printed at the end contains PostgreSQL and HAProxy logs. It contains copied data and generated local credentials. Keep it private.

## Managed runtime contract

Use one owner-private runtime directory with two directories named `a` and `b`. Each has `data/`, `socket/`, and an external `postgresql.conf` with no `data_directory` override. The runtime also contains `state.json` and `settings.json`. Put PostgreSQL management and inter-node replication on the owner-only sockets. Use loopback TCP for the gateway and enforce SCRAM and TLS for the API, ETL, backup, and WAL clients. HAProxy passes the PostgreSQL stream through to the selected node.

Set `settings.json` with these keys.

| Key | Deployment value |
|---|---|
| `postgresBin` | Output of `pg_config --bindir` for PostgreSQL 18 |
| `haproxy` | Absolute path to the HAProxy executable |
| `database` | `pedagoclick_test` |
| `pgUser` | PostgreSQL maintenance role reachable only through the owner-only sockets |
| `systemIdentifier` | String returned by `SELECT system_identifier FROM pg_control_system()` on the source |
| `ports` | Private node ports, for example `{"a":15433,"b":15434}` |
| `gatewayPort` | `15432` |

Initialize `state.json` to `{"active":"a","phase":"serving","needsRejoin":false,"needsBackup":false}` only when A is the verified writer and B is a verified physical standby of A. The controller owns this journal from then on. Preserve it across restarts. The `pedagoclick-ha.service.in` template takes absolute paths for the managed runtime, checkout and Node binary directory. Start database processes through this controller once the service owns the pair.

## Live cutover with a database administrator

1. Take and restore-test a fresh physical backup. Stage the two controlled instances from the live cluster with current WAL. Confirm system ID, replay positions, PostgreSQL settings, TLS, passwords, and recovery roles. Stage listener and service configuration without directing the API to it.
2. Pause app and ETL writes. Wait for the staging standby to replay the final committed position. Have the system PostgreSQL administrator stop and persistently fence `postgresql@18-main.service` before the new managed primary becomes writable. Keep the old data directory protected. Disable the old standalone standby startup job after its replacement is verified.
3. Start the single controller and verify the gateway and read-only peer. Set the backend `DATABASE_URL` to the gateway port while retaining the existing database and credentials. Restart the backend pool. Set `PEDAGOCLICK_DATABASE_PORT=15432` for the warehouse, backup, and WAL services and store matching libpq credentials in protected `etl.gateway.pass` and `replication.gateway.pass`. Restart WAL capture and verify the resulting timeline before reopening writes.
4. Compare counts and representative academic records, run the warehouse reconciliation, and verify a new backup. Before any write to the managed primary, the original system service is the rollback source. After the managed primary accepts writes, recover or follow its timeline before returning traffic to another instance.

The standby follows asynchronously. A primary failure can lose writes it had yet to stream. Interrupted API writes return an error without automatic replay. Both nodes and the gateway share one laptop. OS or disk loss can affect both nodes and the local backups. A promoted node keeps serving after the peer rejoins. The controller records role changes, replay position, and backup verification in its service logs.

## Verified rehearsal

The restored-copy drill completed automatic promotion in seven seconds and detected no missing acknowledged markers. The interrupted transaction returned an error and its uncommitted marker was absent. HAProxy routed the API to the promoted node, the old node rejoined read-only, and the warehouse reconciled. WAL streamed on the promoted timeline, and a backup taken after the new write restored that write. An injected fencing failure kept the other server read-only and returned HTTP 503. After the fence was available, reverse failover and rejoin passed.

The live WAL receiver had been retrying a segment PostgreSQL had already recycled. The existing archive was preserved, and a new verified full backup and continuous WAL archive were established. The live primary and standby stayed on the existing endpoints during this work. The project’s private `.database-local/ha-current` pointer identifies the evidence directory.
