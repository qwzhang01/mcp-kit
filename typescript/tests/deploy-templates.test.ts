import { describe, it, expect } from "vitest";
import {
  generateDockerfile,
  generateDockerignore,
  generateDockerCompose,
  generateK8sDeployment,
  generateK8sService,
  generateK8sConfigMap,
  generateFlyToml,
  generateDeployFiles,
  type DeployTemplateOptions,
} from "../src/cli/deploy-templates.js";
import type { McpYamlConfig } from "../src/yaml-config.js";

const defaultConfig: McpYamlConfig = {
  app: { name: "test-service", version: "1.0.0" },
  server: { transports: ["streamable_http"] },
};

const defaultOpts: DeployTemplateOptions = {
  appName: "test-service",
  appVersion: "1.0.0",
  config: defaultConfig,
};

describe("deploy-templates", () => {
  // ─── Dockerfile ────────────────────────────────────────────────────────

  describe("generateDockerfile", () => {
    it("generates multi-stage Dockerfile with default options", () => {
      const file = generateDockerfile(defaultOpts);
      expect(file.path).toBe("Dockerfile");
      expect(file.content).toContain("FROM node:22-slim AS builder");
      expect(file.content).toContain("EXPOSE 3000");
      expect(file.content).toContain("CMD [\"node\", \"dist/index.js\"]");
      expect(file.content).toContain("HEALTHCHECK");
      expect(file.content).toContain("USER mcp");
    });

    it("uses custom node version and port", () => {
      const file = generateDockerfile({ ...defaultOpts, nodeVersion: "20", port: 8080 });
      expect(file.content).toContain("FROM node:20-slim");
      expect(file.content).toContain("EXPOSE 8080");
    });

    it("includes npm ci and build steps", () => {
      const file = generateDockerfile(defaultOpts);
      expect(file.content).toContain("npm ci --ignore-scripts");
      expect(file.content).toContain("npm run build");
      expect(file.content).toContain("npm prune --omit=dev");
    });

    it("copies mcp.yaml into production image", () => {
      const file = generateDockerfile(defaultOpts);
      expect(file.content).toContain("mcp.yaml");
    });
  });

  // ─── .dockerignore ─────────────────────────────────────────────────────

  describe("generateDockerignore", () => {
    it("generates .dockerignore with common exclusions", () => {
      const file = generateDockerignore(defaultOpts);
      expect(file.path).toBe(".dockerignore");
      expect(file.content).toContain("node_modules");
      expect(file.content).toContain("dist");
      expect(file.content).toContain(".git");
      expect(file.content).toContain(".env");
    });
  });

  // ─── Docker Compose ────────────────────────────────────────────────────

  describe("generateDockerCompose", () => {
    it("generates compose file with app service", () => {
      const file = generateDockerCompose(defaultOpts);
      expect(file.path).toBe("docker-compose.yaml");
      expect(file.content).toContain("app:");
      expect(file.content).toContain("build: .");
      expect(file.content).toContain("3000");
    });

    it("includes Redis service when rate limiting uses Redis", () => {
      const config: McpYamlConfig = {
        ...defaultConfig,
        rateLimit: { redis: { url: "redis://localhost:6379" } },
      };
      const file = generateDockerCompose({ ...defaultOpts, config });
      expect(file.content).toContain("redis:");
      expect(file.content).toContain("redis:7-alpine");
      expect(file.content).toContain("redis-data:");
    });

    it("does not include Redis when rate limiting has no Redis config", () => {
      const file = generateDockerCompose(defaultOpts);
      expect(file.content).not.toContain("redis:7-alpine");
    });
  });

  // ─── Kubernetes ────────────────────────────────────────────────────────

  describe("generateK8sDeployment", () => {
    it("generates K8s deployment manifest", () => {
      const file = generateK8sDeployment(defaultOpts);
      expect(file.path).toBe("k8s/deployment.yaml");
      expect(file.content).toContain("kind: Deployment");
      expect(file.content).toContain("name: test-service");
      expect(file.content).toContain("replicas: 2");
      expect(file.content).toContain("containerPort: 3000");
      expect(file.content).toContain("livenessProbe");
      expect(file.content).toContain("readinessProbe");
      expect(file.content).toContain("resources:");
    });
  });

  describe("generateK8sService", () => {
    it("generates K8s service manifest", () => {
      const file = generateK8sService(defaultOpts);
      expect(file.path).toBe("k8s/service.yaml");
      expect(file.content).toContain("kind: Service");
      expect(file.content).toContain("name: test-service");
      expect(file.content).toContain("type: ClusterIP");
    });
  });

  describe("generateK8sConfigMap", () => {
    it("generates K8s configmap manifest", () => {
      const file = generateK8sConfigMap(defaultOpts);
      expect(file.path).toBe("k8s/configmap.yaml");
      expect(file.content).toContain("kind: ConfigMap");
      expect(file.content).toContain("NODE_ENV");
    });
  });

  // ─── Fly.io ────────────────────────────────────────────────────────────

  describe("generateFlyToml", () => {
    it("generates fly.toml with correct app name and port", () => {
      const file = generateFlyToml(defaultOpts);
      expect(file.path).toBe("fly.toml");
      expect(file.content).toContain('app = "test-service"');
      expect(file.content).toContain("internal_port = 3000");
      expect(file.content).toContain('path = "/health"');
    });

    it("uses custom port", () => {
      const file = generateFlyToml({ ...defaultOpts, port: 8080 });
      expect(file.content).toContain("internal_port = 8080");
    });
  });

  // ─── Batch generation ──────────────────────────────────────────────────

  describe("generateDeployFiles", () => {
    it("generates docker files for docker target", () => {
      const files = generateDeployFiles(["docker"], defaultOpts);
      const paths = files.map((f) => f.path);
      expect(paths).toContain("Dockerfile");
      expect(paths).toContain(".dockerignore");
    });

    it("generates compose file for docker-compose target", () => {
      const files = generateDeployFiles(["docker-compose"], defaultOpts);
      expect(files).toHaveLength(1);
      expect(files[0].path).toBe("docker-compose.yaml");
    });

    it("generates K8s manifests for k8s target", () => {
      const files = generateDeployFiles(["k8s"], defaultOpts);
      const paths = files.map((f) => f.path);
      expect(paths).toContain("k8s/deployment.yaml");
      expect(paths).toContain("k8s/service.yaml");
      expect(paths).toContain("k8s/configmap.yaml");
    });

    it("generates fly.toml for fly target", () => {
      const files = generateDeployFiles(["fly"], defaultOpts);
      expect(files).toHaveLength(1);
      expect(files[0].path).toBe("fly.toml");
    });

    it("generates all files for all targets", () => {
      const files = generateDeployFiles(["docker", "docker-compose", "k8s", "fly"], defaultOpts);
      expect(files.length).toBeGreaterThanOrEqual(7);
    });
  });
});
