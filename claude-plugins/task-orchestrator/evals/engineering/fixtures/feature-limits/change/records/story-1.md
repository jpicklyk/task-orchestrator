# Story 1 builder record
AC1: test/upload.test.js "a large file is refused".
AC2: test/upload.test.js "uploads are limited per day".
AC3: test/upload.test.js "a refused upload does not count".
Every test was seen failing without the change. Self-review: whole diff read.
