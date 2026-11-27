/**
 * A place name that may wrap after its hyphens: Android's line breaker doesn't break "Újpest-központ" at the hyphen and
 * cuts the word instead ("Újpest-közpon / t"). A zero-width space after each hyphen gives it the break the web gets.
 */
export const breakable = (name: string | null | undefined) => (name ? name.replace(/-(?=\S)/g, '-​') : name)
