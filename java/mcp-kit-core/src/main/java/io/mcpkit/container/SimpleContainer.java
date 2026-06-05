package io.mcpkit.container;

import io.mcpkit.errors.ErrorCodes;
import io.mcpkit.errors.MCPKitError;

import java.util.HashMap;
import java.util.Map;

/**
 * Lightweight IoC container for mcp-kit.
 *
 * <p>Supports:
 * <ul>
 *   <li>Registering class types (instantiated lazily on first resolve)</li>
 *   <li>Registering pre-built instances</li>
 *   <li>Child containers that delegate to parent for unresolved tokens</li>
 *   <li>Singleton semantics (one instance per token per container)</li>
 * </ul>
 *
 * <p>This is intentionally minimal - no circular dependency detection,
 * no scopes, no AOP. For complex DI needs, use Spring Bridge (future).
 */
public class SimpleContainer {

    private final Map<Class<?>, Object> instances = new HashMap<>();
    private final Map<Class<?>, Class<?>> registrations = new HashMap<>();
    private final SimpleContainer parent;

    public SimpleContainer() {
        this.parent = null;
    }

    private SimpleContainer(SimpleContainer parent) {
        this.parent = parent;
    }

    /**
     * Registers a class type. The instance will be created via no-arg constructor on first resolve.
     */
    public <T> void register(Class<T> type) {
        registrations.put(type, type);
    }

    /**
     * Registers a class type with an implementation class.
     */
    public <T> void register(Class<T> type, Class<? extends T> impl) {
        registrations.put(type, impl);
    }

    /**
     * Registers a pre-built instance for the given type token.
     */
    public <T> void registerValue(Class<T> type, T instance) {
        instances.put(type, instance);
    }

    /**
     * Resolves an instance for the given type.
     * Checks this container first, then delegates to parent.
     *
     * @throws MCPKitError with MCPKIT-CORE-003 if not found
     */
    @SuppressWarnings("unchecked")
    public <T> T resolve(Class<T> type) {
        // Check pre-built instances first
        if (instances.containsKey(type)) {
            return (T) instances.get(type);
        }

        // Check registrations and instantiate
        if (registrations.containsKey(type)) {
            Class<?> implClass = registrations.get(type);
            T instance = (T) instantiate(implClass);
            instances.put(type, instance); // cache as singleton
            return instance;
        }

        // Delegate to parent
        if (parent != null) {
            return parent.resolve(type);
        }

        throw new MCPKitError(
                ErrorCodes.CORE_DEPENDENCY_NOT_FOUND,
                "Dependency not registered: " + type.getName() + ". " +
                "Register it with app.register(" + type.getSimpleName() + ".class) before calling run()."
        );
    }

    /**
     * Returns true if this container (or its parent) can resolve the given type.
     */
    public boolean has(Class<?> type) {
        if (instances.containsKey(type) || registrations.containsKey(type)) {
            return true;
        }
        return parent != null && parent.has(type);
    }

    /**
     * Creates a child container that inherits from this container.
     * Registrations in the child override the parent.
     */
    public SimpleContainer createChild() {
        return new SimpleContainer(this);
    }

    private Object instantiate(Class<?> clazz) {
        try {
            return clazz.getDeclaredConstructor().newInstance();
        } catch (Exception e) {
            throw new MCPKitError(
                    ErrorCodes.CORE_DEPENDENCY_NOT_FOUND,
                    "Failed to instantiate " + clazz.getName() + ": " + e.getMessage(),
                    e
            );
        }
    }
}
