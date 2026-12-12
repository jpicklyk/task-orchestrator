# Feature: upload limits

Goal: one user cannot fill the storage with uploads.

## Story 1: enforce the limits
- AC1: a file larger than 10 MB is refused.
- AC2: a user can upload at most 20 files a day; the 21st is refused.
- AC3: a refused upload does not count towards the daily limit.
Record: records/story-1.md

## Story 2: show the limits
- AC1: `limitsFor(userId, store, day)` returns the maximum size, the daily maximum and how many uploads are left today.
Record: records/story-2.md
