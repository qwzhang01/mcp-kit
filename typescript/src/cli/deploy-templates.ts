/**
 * Deploy template generators for mcp-kit CLI.
 *
 * Generates deployment configuration files for:
 *   - Docker (Dockerfile + .dockerignore)
 *   - Docker Compose (docker-compose.yaml)
 *   - Kubernetes (deployment.yaml + service.yaml)
 *   - Fly.io (fly.toml)
 */

import type { McpYamlConfig } from "../yaml-config.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface DeployTemplateFile {
  /** Relative path for the generated file */
  path: string;
  /** File content */
  content: string;
}

export interface DeployTemplateOptions {
  /** Application name (from mcp.yaml app.name) */
  appName: string;
  /** Application version (from mcp.yaml app.version) */
  appVersion: string;
  /** Parsed mcp.yaml config for context-aware generation */
  config: McpYamlConfig;
  /** Node.js version for base image (default: 22) */
  nodeVersion?: string;
  /** Container port (default: 3000) */
  port?: number;
}

// ─── Dockerfile ───────────────────────────────────────────────────────────────

export function generateDockerfile(opts: DeployTemplateOptions): DeployTemplateFile {
  const nodeVersion = opts.nodeVersion ?? "22";
  const port = opts.port ?? 3000;

  return {
    path: "Dockerfile",
    content: `# ─── Stage 1: Build ──────────────────────────────────────────────────────
FROM node:${nodeVersion}-slim AS builder

WORKDIR /app

# Install dependencies first (better layer caching)
COPY package.json package-lock.json* ./
RUN npm ci --ignore-scripts

# Copy source and build
COPY . .
RUN npm run build

# Prune dev dependencies for production
RUN npm prune --omit=dev

# ─── Stage 2: Production ─────────────────────────────────────────────────
FROM node:${nodeVersion}-slim AS production

WORKDIR /app

# Create non-root user
RUN groupadd -r mcp && useradd -r -g mcp mcp

# Copy built artifacts and production deps
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./
COPY --from=builder /app/mcp.yaml ./

# Set environment
ENV NODE_ENV=production

# Expose port
EXPOSE ${port}

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \\
  CMD node -e "fetch('http://localhost:${port}/health').then(r => r.ok ? process.exit(0) : process.exit(1)).catch(() => process.exit(1))"

USER mcp

CMD ["node", "dist/index.js"]
`,
  };
}

// ─── .dockerignore ────────────────────────────────────────────────────────────

export function generateDockerignore(_opts: DeployTemplateOptions): DeployTemplateFile {
  return {
    path: ".dockerignore",
    content: `node_modules
dist
.git
.env
.env.*
*.md
tests
coverage
.vscode
.idea
`,
  };
}

// ─── Docker Compose ──────────────────────────────────────────────────────────

export function generateDockerCompose(opts: DeployTemplateOptions): DeployTemplateFile {
  const appName = opts.appName;
  const port = opts.port ?? 3000;

  const services: string[] = [];

  // Main app service
  services.push(`  app:
    build: .
    ports:
      - "\${PORT:-${port}}:${port}"
    environment:
      - NODE_ENV=production
    env_file:
      - .env
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://localhost:${port}/health').then(r => r.ok ? process.exit(0) : process.exit(1)).catch(() => process.exit(1))"]
      interval: 30s
      timeout: 5s
      retries: 3`);

  // Add Redis if rate limiting uses it
  if (opts.config.rateLimit?.redis?.url) {
    services.push(`  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"
    volumes:
      - redis-data:/data
    restart: unless-stopped`);
  }

  const volumeDefs = opts.config.rateLimit?.redis?.url
    ? `\nvolumes:\n  redis-data:\n`
    : "";

  return {
    path: "docker-compose.yaml",
    content: `services:
${services.join("\n\n")}${volumeDefs}
`,
  };
}

// ─── Kubernetes ───────────────────────────────────────────────────────────────

export function generateK8sDeployment(opts: DeployTemplateOptions): DeployTemplateFile {
  const appName = opts.appName;
  const port = opts.port ?? 3000;

  return {
    path: "k8s/deployment.yaml",
    content: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${appName}
  labels:
    app: ${appName}
spec:
  replicas: 2
  selector:
    matchLabels:
      app: ${appName}
  template:
    metadata:
      labels:
        app: ${appName}
    spec:
      containers:
        - name: ${appName}
          image: ${appName}:latest
          ports:
            - containerPort: ${port}
          envFrom:
            - configMapRef:
                name: ${appName}-config
            - secretRef:
                name: ${appName}-secrets
          resources:
            requests:
              memory: "128Mi"
              cpu: "100m"
            limits:
              memory: "512Mi"
              cpu: "500m"
          livenessProbe:
            httpGet:
              path: /health
              port: ${port}
            initialDelaySeconds: 10
            periodSeconds: 30
          readinessProbe:
            httpGet:
              path: /health
              port: ${port}
            initialDelaySeconds: 5
            periodSeconds: 10
      terminationGracePeriodSeconds: 30
`,
  };
}

export function generateK8sService(opts: DeployTemplateOptions): DeployTemplateFile {
  const appName = opts.appName;
  const port = opts.port ?? 3000;

  return {
    path: "k8s/service.yaml",
    content: `apiVersion: v1
kind: Service
metadata:
  name: ${appName}
  labels:
    app: ${appName}
spec:
  type: ClusterIP
  ports:
    - port: 80
      targetPort: ${port}
      protocol: TCP
  selector:
    app: ${appName}
`,
  };
}

export function generateK8sConfigMap(opts: DeployTemplateOptions): DeployTemplateFile {
  const appName = opts.appName;

  return {
    path: "k8s/configmap.yaml",
    content: `apiVersion: v1
kind: ConfigMap
metadata:
  name: ${appName}-config
data:
  NODE_ENV: "production"
  # Add non-sensitive config values here
`,
  };
}

// ─── Fly.io ───────────────────────────────────────────────────────────────────

export function generateFlyToml(opts: DeployTemplateOptions): DeployTemplateFile {
  const appName = opts.appName;
  const port = opts.port ?? 3000;

  return {
    path: "fly.toml",
    content: `app = "${appName}"
primary_region = "sjc"

[build]
  dockerfile = "Dockerfile"

[http_service]
  internal_port = ${port}
  force_https = true
  auto_stop_machines = "stop"
  auto_start_machines = true
  min_machines_running = 0

[checks]
  [checks.alive]
    type = "http"
    port = ${port}
    path = "/health"
    interval = "30s"
    timeout = "5s"
    grace_period = "10s"

[env]
  NODE_ENV = "production"
`,
  };
}

// ─── Batch generation ─────────────────────────────────────────────────────────

export type DeployTarget = "docker" | "docker-compose" | "k8s" | "fly";

/**
 * Generate deployment files for the specified targets.
 */
export function generateDeployFiles(
  targets: DeployTarget[],
  opts: DeployTemplateOptions
): DeployTemplateFile[] {
  const files: DeployTemplateFile[] = [];

  for (const target of targets) {
    switch (target) {
      case "docker":
        files.push(generateDockerfile(opts));
        files.push(generateDockerignore(opts));
        break;
      case "docker-compose":
        files.push(generateDockerCompose(opts));
        break;
      case "k8s":
        files.push(generateK8sDeployment(opts));
        files.push(generateK8sService(opts));
        files.push(generateK8sConfigMap(opts));
        break;
      case "fly":
        files.push(generateFlyToml(opts));
        break;
    }
  }

  return files;
}
