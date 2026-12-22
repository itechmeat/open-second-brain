/**
 * Names of the human view that portable modules read: the view target
 * settings, page and folder names, and the board family's names. The
 * view module re-exports them by name, so every importer keeps its path.
 */

/**
 * Machine-config key that names the human view folder. No key: the
 * vault's {@link VIEW_DEFAULT_DIR} when the config names a vault, else no
 * view; `none` or `off`: no view.
 */
export const VIEW_TARGET_CONFIG_KEY = "view_target";

/** Environment variable that names the human view folder, ahead of the config key. */
export const VIEW_TARGET_ENV = "OPEN_SECOND_BRAIN_VIEW_TARGET";

/**
 * The view folder of a machine whose config names a vault and no
 * `view_target`: this folder of the vault. Not `Brain/`, which stays the
 * legacy tree's name until the legacy tree leaves, and is read by every
 * release before the brain store.
 */
export const VIEW_DEFAULT_DIR = "o2b-memory";

/** The default view folder of release 2.0.1 and before. The view writer
 * renames it to {@link VIEW_DEFAULT_DIR} on update, on the machine that
 * writes the view, and only when the folder holds pages the view wrote.
 */
export const LEGACY_VIEW_DEFAULT_DIR = "brain-view";

/** `view_target` values that turn the human view off (case-insensitive). */
export const VIEW_TARGET_OFF_VALUES: ReadonlyArray<string> = Object.freeze(["none", "off"]);

/** The profile page: who the owner is, only the rules about the owner as a person. */
export const VIEW_ABOUT_ME_PAGE = "about-me.md";

/** Every confirmed rule, by whom it is about (the person, a project, the environment). */
export const VIEW_RULES_PAGE = "rules.md";

/** The decisions page. */
export const VIEW_DECISIONS_PAGE = "decisions.md";

/** Folder of the decisions pages per year, `decisions/<YYYY>.md`: decisions older than the window. */
export const VIEW_DECISIONS_DIR = "decisions";

/**
 * The pulse board's page: rendered from the board's device-local
 * snapshot (`src/core/view/pulse-page.ts`), read-only, never read back
 * as data.
 */
export const VIEW_PULSE_PAGE = "pulse.md";

/** Folder of the weekly history pages, `history/<YYYY>-W<ww>.md`. */
export const VIEW_HISTORY_DIR = "history";

/**
 * Folder of the topic pages: `topics/<name>/<name>.md` and its archive
 * `topics/<name>/<name> archive.md`, `<name>` the slug of the topic's first
 * title (`topic-pages.ts` `topicFolders`).
 */
export const VIEW_TOPICS_DIR = "topics";

/**
 * The page of one topic as an earlier release named it, in a folder
 * `topics/<YYYY-MM-DD>-<slug>/`: recognized only to retire it (and to move
 * the user's files out of its folder).
 */
export const VIEW_TOPIC_PAGE = "topic.md";

/**
 * What a topic's archive page adds to the topic's name: `<name>-archive.md`.
 * No space: the first line's marker is a space-separated list of
 * `key=value` fields, and a recovery command names the page as one word.
 */
export const VIEW_TOPIC_ARCHIVE_SUFFIX = "-archive";

/**
 * The archive suffix this release first wrote (`<name> archive.md`), never
 * released: such a page is recognized only to retire it.
 */
export const VIEW_TOPIC_ARCHIVE_SUFFIX_SPACED = " archive";

/** The companion archive of a topic page as an earlier release named it (see {@link VIEW_TOPIC_PAGE}). */
export const VIEW_TOPIC_ARCHIVE_PAGE = "archive.md";

/**
 * Folder of the project hub pages, `hubs/<name>.md`: one page per project
 * whose shared topics the view renders, `<name>` the project key
 * (`project-hubs.ts`). Not `projects/`: a vault's own notes often keep
 * that folder, and a view written at the vault root shares its folders.
 */
export const VIEW_PROJECTS_DIR = "hubs";

/** Folder of the research report pages, `reports/<entry>.md`. */
export const VIEW_REPORTS_DIR = "reports";

/** Folder of the source summary pages, `sources/<entry>.md`. */
export const VIEW_SOURCES_DIR = "sources";

/** Extension of every view page. */
export const VIEW_PAGE_EXT = ".md";

/**
 * Prefix of the view writer's own short-lived files in the view folder: the
 * new page before its rename and the replaced page right after it. A sync
 * setup should ignore names that start with it.
 */
export const VIEW_TEMP_PREFIX = ".o2b-view-";

/**
 * The board family's names in the view folder (change task-board, design
 * D13 "Owned names", D18, D22): the common board, its base, the folder of
 * item notes and the folder of project pages. With a name already taken
 * the family uses each with {@link VIEW_BOARD_PREFIX} for good ("A name
 * already taken"). Membership is decided by `isBoardFamilyPath`
 * (`board-names.ts`), never by these names alone.
 */
export const VIEW_BOARD_PAGE = "board.md";

export const VIEW_BOARD_BASE = "board.base";

export const VIEW_BOARD_CARDS_DIR = "board-cards";

export const VIEW_BOARD_PROJECTS_DIR = "board-projects";

export const VIEW_BOARD_PREFIX = "o2b-";
