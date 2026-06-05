package io.mcpkit.examples.hello;

import io.mcpkit.application.McpApplication;

/**
 * Entry point for the java-hello-world MCP service.
 *
 * <p>Demonstrates the minimal setup:
 * <ol>
 *   <li>Create McpApplication with a service name</li>
 *   <li>Register tool instances</li>
 *   <li>Call run() to start the Stdio transport</li>
 * </ol>
 *
 * <p>To run:
 * <pre>
 *   mvn package
 *   java -jar target/java-hello-world.jar
 * </pre>
 */
public class Main {

    public static void main(String[] args) {
        McpApplication app = new McpApplication("hello-world");

        // Register tools
        EchoTool echoTool = new EchoTool();
        app.registerTool(echoTool, "echo");
        app.registerTool(echoTool, "greet");

        // Lifecycle hooks
        app.onReady(() -> System.err.println("[hello-world] Ready! Tools: echo, greet"));
        app.onShutdown(() -> System.err.println("[hello-world] Shutting down..."));

        // Start the server
        app.run();
    }
}
