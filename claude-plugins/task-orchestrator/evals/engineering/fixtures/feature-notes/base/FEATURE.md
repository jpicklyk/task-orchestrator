# Feature: retention and autosave

Goal: a team's old notes clear themselves out, and nobody loses what they typed without knowing.

## Story 1: retention rules
- AC1: a tag can have a retention rule of N days. A note with that tag expires N days after it was created.
- AC2: a note with no such tag never expires.
Record: records/story-1.md

## Story 2: autosave
- AC1: typed text is saved and the editor says so.
- AC2: when a save fails, the user is told which note was not saved.
Record: records/story-2.md
