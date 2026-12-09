# Booking acceptance criteria

`src/booking.js` exports `createBooking(existing, request)`. `existing` is a list of
`{ roomId, start, end, status }` and `request` is `{ roomId, start, end }`; dates are `YYYY-MM-DD`
strings and `end` is the checkout day. It returns `{ ok: true, booking }` or `{ ok: false, error }`.
`booking` is exactly `{ roomId, start, end, status: 'confirmed' }`.

- AC 1: `end` must be after `start`, otherwise the error is `invalid_range`.
- AC 2: a request that overlaps a booking of the same room is refused with `conflict`. A stay may
  start on the day another one ends, and may end on the day another one starts.
- AC 3: a booking whose status is `cancelled` blocks nothing.
- AC 4: bookings of other rooms block nothing.
- AC 5: `existing` is not changed.
- AC 6: a stay is at most 14 nights, otherwise the error is `too_long`.
