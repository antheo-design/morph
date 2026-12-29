/**
 * A table that is looked up by names from the code being checked. Those can be anything, `toString` and `constructor`
 * included, which every ordinary object answers: this one has the names it lists and no others.
 */
export const table = <T>(entries: Readonly<Record<string, T>>): Readonly<Record<string, T>> => Object.assign(Object.create(null) as Record<string, T>, entries);
