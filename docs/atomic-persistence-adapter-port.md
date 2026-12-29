# Atomic Persistence Adapter Port Contract

## Purpose

Define a minimal, provider-neutral asynchronous adapter port for the tenant-scoped atomic write proposal. This is an interface and dispatch contract only; it is not a database implementation.

## Port

An adapter exposes an own data property `version: 1` and an `applyAtomicWrite(request)` method. The method may be an own method or a class prototype method and returns a promise or value matching the normalized atomic write result.

The dispatcher:
- validates adapter shape before dispatch;
- validates and copies the proposal before any adapter call;
- freezes the request and nested scope against accidental mutation;
- invokes exactly one adapter operation;
- validates the returned operation ID, expected revision, status, and actual revision;
- propagates adapter errors and never retries automatically.

## Ambiguous failures and idempotency

A timeout or connection loss can occur after the database committed. The dispatcher must not retry automatically. A production adapter must provide durable, tenant-scoped idempotency keyed by operation ID and immutable payload digest. The caller must reconcile an ambiguous outcome using the same operation identity before deciding whether a new operation is appropriate.

## Production adapter requirements

The implementation must derive actor and tenant scope from verified server-side identity, enforce resource ownership and tenant predicates, and perform create-if-absent/CAS in one SQL statement or transaction. It must atomically bind operation ID to payload digest, reject key reuse with a different digest, and persist auditable outcomes. Least-privilege credentials and RLS or equivalent database isolation remain mandatory.

## Safety boundary

This module does not authenticate users, authorize capabilities, verify approval evidence, connect to a database, prove transaction isolation, persist idempotency records, or guarantee exactly-once external effects. The adapter's returned result is shape-validated, not independently verified against database state. No schema, migration, RLS policy, production data, or live database is changed.

## Evaluation

Tests cover adapter shape, class methods, request immutability, proposal preflight, normalized outcomes, result substitution, accessor rejection, error propagation, and the no-automatic-retry guarantee. Exact-head CI and Security Audit are required before merge.
