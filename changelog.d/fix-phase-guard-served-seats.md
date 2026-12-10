### Plugin

- **A seat's first read counts even when the item names it nowhere.** The phase guard records a seat's first read of an item already in its phase, and later reads of a sibling or parent record nothing. A declared seat that owns no note and first reads an item outside its phase was not seen as a seat of that item, so its later read of a sibling in its phase was recorded and could block its stop on that sibling's notes. Such a read is now kept and settled when the seat stops, from the served schema of the item it read, with no extra read while the seat works.
