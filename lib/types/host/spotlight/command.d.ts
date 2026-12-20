/**
 * Shell command and file-type classifiers ported from OMP `spotlight/shape/command.ts`,
 * extended with Windows PowerShell / dotnet / DSH tool conventions.
 *
 * @module
 */
/** Source-code extensions eligible for indentation outlining and source-read budgets. */
export declare const SOURCE_PATH: RegExp;
/** Documentation extensions eligible for Markdown section folding. */
export declare const DOC_FILE: RegExp;
/** Markdown extensions. */
export declare const MARKDOWN_FILE: RegExp;
/** Project/skill instruction Markdown files kept whole on first read, seen-collapsed on repeat. */
export declare const INSTRUCTION_DOC: RegExp;
/** Split shell command on `;`, `&&`, `||`, and newlines outside quotes. */
export declare function segments(command: string): string[];
export declare function printsFiles(command: string): boolean;
export declare function namesSource(command: string): boolean;
export declare function isTestRun(command: string): boolean;
export declare function runsProgram(command: string): boolean;
export declare function runsAgent(command: string): boolean;
export declare function isSearch(command: string): boolean;
