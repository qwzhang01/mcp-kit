/**
 * mcp-kit templates — template management commands.
 *
 * Usage:
 *   mcp-kit templates list              - List all available templates
 *   mcp-kit templates validate <id>     - Validate a template by ID
 */
import { listTemplates, getTemplate, validateTemplate } from "./templates.js";

export function runTemplatesList(): void {
  const templates = listTemplates();
  console.log(`Available templates (${templates.length}):\n`);
  for (const t of templates) {
    console.log(`  ${t.id.padEnd(28)} ${t.name}`);
    console.log(`  ${"".padEnd(28)} ${t.description}`);
    if (t.tags.length > 0) {
      console.log(`  ${"".padEnd(28)} tags: ${t.tags.join(", ")}`);
    }
    console.log();
  }
  console.log(`Usage: mcp-kit init --template <id>`);
}

export function runTemplatesValidate(id: string): void {
  const template = getTemplate(id);
  if (!template) {
    const available = listTemplates().map((t) => t.id).join(", ");
    console.error(`❌ Template "${id}" not found.`);
    console.error(`Available: ${available}`);
    process.exit(1);
  }

  console.log(`Validating template "${id}"...`);
  const result = validateTemplate(template);

  if (result.errors.length > 0) {
    console.log(`\n❌ Errors (${result.errors.length}):`);
    for (const e of result.errors) {
      console.log(`   • ${e}`);
    }
  }

  if (result.warnings.length > 0) {
    console.log(`\n⚠️  Warnings (${result.warnings.length}):`);
    for (const w of result.warnings) {
      console.log(`   • ${w}`);
    }
  }

  if (result.valid) {
    console.log(`\n✅ Template "${id}" is valid.`);
  } else {
    console.log(`\n❌ Template "${id}" has ${result.errors.length} error(s).`);
    process.exit(1);
  }
}
