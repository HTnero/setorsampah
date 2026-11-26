#!/bin/sh
# Runs once, when the production database is first created: lets the backup service
# take base backups over the network (stage 7.4).
set -eu
echo "host replication all all scram-sha-256" >> "$PGDATA/pg_hba.conf"
