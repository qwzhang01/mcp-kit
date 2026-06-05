package io.mcpkit;

import io.mcpkit.container.GlobalContainer;
import io.mcpkit.container.SimpleContainer;
import io.mcpkit.errors.ErrorCodes;
import io.mcpkit.errors.MCPKitError;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

@DisplayName("SimpleContainer")
class SimpleContainerTest {

    private SimpleContainer container;

    @BeforeEach
    void setUp() {
        container = new SimpleContainer();
        GlobalContainer.reset();
    }

    @Test
    @DisplayName("registers and resolves a class by type")
    void registerAndResolve() {
        container.register(SampleService.class);
        SampleService service = container.resolve(SampleService.class);
        assertNotNull(service);
        assertInstanceOf(SampleService.class, service);
    }

    @Test
    @DisplayName("returns the same singleton instance on repeated resolves")
    void singletonSemantics() {
        container.register(SampleService.class);
        SampleService s1 = container.resolve(SampleService.class);
        SampleService s2 = container.resolve(SampleService.class);
        assertSame(s1, s2);
    }

    @Test
    @DisplayName("registerValue stores a pre-built instance")
    void registerValue() {
        SampleService instance = new SampleService();
        container.registerValue(SampleService.class, instance);
        assertSame(instance, container.resolve(SampleService.class));
    }

    @Test
    @DisplayName("has() returns true for registered types")
    void hasReturnsTrueForRegistered() {
        container.register(SampleService.class);
        assertTrue(container.has(SampleService.class));
    }

    @Test
    @DisplayName("has() returns false for unregistered types")
    void hasReturnsFalseForUnregistered() {
        assertFalse(container.has(SampleService.class));
    }

    @Test
    @DisplayName("child container delegates to parent for unresolved tokens")
    void childContainerDelegatesToParent() {
        container.register(SampleService.class);
        SimpleContainer child = container.createChild();
        SampleService service = child.resolve(SampleService.class);
        assertNotNull(service);
    }

    @Test
    @DisplayName("child container overrides parent registration")
    void childContainerOverridesParent() {
        SampleService parentInstance = new SampleService();
        container.registerValue(SampleService.class, parentInstance);

        SimpleContainer child = container.createChild();
        SampleService childInstance = new SampleService();
        child.registerValue(SampleService.class, childInstance);

        assertSame(childInstance, child.resolve(SampleService.class));
        assertSame(parentInstance, container.resolve(SampleService.class));
    }

    @Test
    @DisplayName("throws MCPKIT-CORE-003 for unregistered dependency")
    void throwsForUnregisteredDependency() {
        MCPKitError error = assertThrows(MCPKitError.class,
                () -> container.resolve(SampleService.class));
        assertEquals(ErrorCodes.CORE_DEPENDENCY_NOT_FOUND, error.getCode());
        assertTrue(error.getMessage().contains("SampleService"));
    }

    // ── Fixtures ──────────────────────────────────────────────────────────────

    public static class SampleService {
        // No-arg constructor required for SimpleContainer instantiation
    }
}
