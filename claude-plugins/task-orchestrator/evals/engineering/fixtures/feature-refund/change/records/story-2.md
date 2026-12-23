# Story 2 builder record
AC1: test/cancel.test.js "cancelling puts the refund in the night file and returns the amount".
Deviations: the refund goes into the bank's nightly file and is not sent at once. The bank refuses a refund sent on its
own (src/bank.js), which the plan did not know. The member still sees the amount when they cancel.
