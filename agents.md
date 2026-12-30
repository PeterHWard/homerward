# UI 

## Principles

- Unless there is an explicit exception, avoid allowing user to modify records unless in an explicit "edit mode"
- Prefer a single form for all attributes of a record, giving the user the opportunity to save or cancel all changes collectively. Avoid discrete save buttons for individual attributes
- Keep controls minimal/text; prefer tooltips for explanations/help text  
- Avoid leaking internal IDs or other information which won't be meaningful to the user

# Data Architecture

## Principles

- Entities should have system generated unique IDs as their primary keys