package io.mcpkit.container;

/**
 * Global container registry for mcp-kit.
 * Provides a process-level singleton container instance.
 * Use resetGlobalContainer() in tests to ensure isolation.
 */
public final class GlobalContainer {

    private static SimpleContainer instance = new SimpleContainer();

    private GlobalContainer() {}

    public static SimpleContainer get() {
        return instance;
    }

    /**
     * Resets the global container to a fresh instance.
     * Intended for use in tests only.
     */
    public static void reset() {
        instance = new SimpleContainer();
    }
}
