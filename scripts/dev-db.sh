#!/usr/bin/env bash
# Ensures the local PostgreSQL 16 cluster is running (sandbox/dev helper).
pg_isready -h 127.0.0.1 -q && exit 0
pg_lsclusters | grep -q online || pg_ctlcluster 16 main start
for i in $(seq 1 20); do pg_isready -h 127.0.0.1 -q && exit 0; sleep 0.5; done
echo "postgres not ready" >&2; exit 1
