/** What the store reads from its composition. */
export interface NearTokenGroupPreferencesDeps {
    /** The profile home the file lives in; undefined when the composition exposes none. */
    home: () => string | undefined;
    /** Reports a failed read or write without failing the request that caused it. */
    logger?: {
        warn?: (message: string, error?: unknown) => void;
    };
}
/** The per-conversation group preferences the provider routes by. */
export declare class NearTokenGroupPreferences {
    private readonly deps;
    /** The live choices, keyed by conversation id. */
    private readonly entries;
    /** In-flight first read; every caller waits on the same one. */
    private loading;
    /** Tail of the write queue, so two saves never interleave. */
    private writing;
    /** @param deps - where the file lives and where failures are reported. */
    constructor(deps: NearTokenGroupPreferencesDeps);
    /**
     * Read the stored file once. The request path waits on this before its first
     * {@link peek}, so a restarted process answers with the choices it saved.
     * @returns after the first read settled, whether or not it found a file.
     */
    ensureLoaded(): Promise<void>;
    /**
     * The group one conversation routes through, as last chosen.
     *
     * Synchronous by design: the request path calls this once per generation and
     * must not wait on the filesystem. Call {@link ensureLoaded} first.
     * @param session - the conversation id, when the request carries one.
     * @returns the chosen group, or undefined when this conversation chose none.
     */
    peek(session: string | undefined): string | undefined;
    /**
     * Record one conversation's choice and mirror the table to disk.
     * @param session - the conversation the choice belongs to.
     * @param group - the group to route through from now on.
     * @returns after the write landed, or was found unnecessary.
     */
    set(session: string, group: string): Promise<void>;
    /**
     * Forget one conversation's choice, when the group it named is gone.
     * @param session - the conversation to clear.
     * @returns after the write landed, or was found unnecessary.
     */
    clear(session: string): Promise<void>;
    /** Drop the least recently chosen rows past {@link MAX_SESSIONS}. */
    private evict;
    /** Where the table lives, when the composition exposes a profile home. */
    private path;
    /** Load the saved table, treating a missing or damaged file as empty. */
    private restore;
    /**
     * Mirror the live table to disk.
     *
     * Writes queue behind one another and each lands atomically: a reader (a
     * restarted process) must never open a half-written file.
     * @returns after this write landed, or was found unnecessary.
     */
    private persist;
}
