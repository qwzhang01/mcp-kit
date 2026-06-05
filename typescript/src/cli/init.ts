/**
 * mcp-kit init — interactive project scaffolding.
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import inquirer from "inquirer";
import { getTemplate, listTemplates } from "./templates.js";

// ─── Main ─────────────────────────────────────────────────────────────────────

export async function runInit(nameArg?: string, templateArg?: string): Promise<void> {
  const cwd = process.cwd();

  // Check if directory is non-empty
  const entries = readdirSync(cwd).filter(
    (e) => !e.startsWith(".") && e !== "node_modules"
  );

  if (entries.length > 0) {
    const { proceed } = await inquirer.prompt<{ proceed: boolean }>([
      {
        type: "confirm",
        name: "proceed",
        message: `Directory is not empty (${entries.length} files/dirs found). Continue anyway?`,
        default: false,
      },
    ]);
    if (!proceed) {
      console.log("Aborted.");
      process.exit(0);
    }
  }

  // Get project name
  const defaultName = nameArg ?? basename(cwd);
  const { projectName } = await inquirer.prompt<{ projectName: string }>([
    {
      type: "input",
      name: "projectName",
      message: "Project name:",
      default: defaultName,
    },
  ]);

  const name = (projectName ?? defaultName).trim() || defaultName;

  // Select template
  const templates = listTemplates();
  let selectedTemplateId = templateArg ?? "typescript";

  if (!templateArg) {
    const { templateId } = await inquirer.prompt<{ templateId: string }>([
      {
        type: "list",
        name: "templateId",
        message: "Select a project template:",
        choices: templates.map((t) => ({
          name: `${t.name} — ${t.description}`,
          value: t.id,
        })),
        default: "typescript",
      },
    ]);
    selectedTemplateId = templateId;
  }

  const template = getTemplate(selectedTemplateId);
  if (!template) {
    console.error(`❌ Unknown template "${selectedTemplateId}"`);
    console.error(`Available templates: ${templates.map((t) => t.id).join(", ")}`);
    process.exit(1);
  }

  console.log(`\nScaffolding project "${name}" with template "${template.metadata.name}"...`);

  // Generate files from template
  const files = template.generate(name);

  for (const file of files) {
    const filePath = join(cwd, file.path);
    const fileDir = dirname(filePath);

    // Create parent directories
    mkdirSync(fileDir, { recursive: true });

    // Check if file already exists
    if (existsSync(filePath)) {
      const { overwrite } = await inquirer.prompt<{ overwrite: boolean }>([
        {
          type: "confirm",
          name: "overwrite",
          message: `File ${file.path} already exists. Overwrite?`,
          default: false,
        },
      ]);
      if (!overwrite) continue;
    }

    writeFileSync(filePath, file.content, "utf-8");
    console.log(`  ✓ ${file.path}`);
  }

  console.log(`
✅ Project "${name}" created!

Next steps:
  npm install
  npm run dev

Happy building! 🚀
`);
}
