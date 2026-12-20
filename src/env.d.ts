/** The build's settings the page reads (`import.meta.env`), beyond those Vite gives every build. */
interface ImportMetaEnv {
    /** The origin of the guard's own host (`src/ui/guardClient.ts`, `guardBaseOf`). Left out: this same origin. */
    readonly VITE_GUARD_BASE?: string;
}
