import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { renderTemplate } from '@/lib/email-template-utils';
import { prisma } from '@/lib/database';

export const dynamic = 'force-dynamic';

// Mock data for template previews
function getMockVariables(requiredVars: string[], optionalVars: string[]): Record<string, any> {
  const mockValues: Record<string, string | number | boolean> = {
    // Common variables
    userName: 'John Doe',
    userEmail: 'john.doe@example.com',
    organizationName: 'Acme Corporation',
    organizationUrl: 'https://example.com',
    activationLink: 'https://example.com/activate/abc123',
    resetLink: 'https://example.com/reset-password/abc123',
    verificationCode: '123456',
    subject: 'Welcome to Our Platform',
    message: 'This is a test message',
    companyName: 'Acme Corp',
    supportEmail: 'support@example.com',
    supportLink: 'https://support.example.com',
    actionUrl: 'https://example.com/action',
    actionText: 'Click Here',
    year: new Date().getFullYear(),
    date: new Date().toISOString().split('T')[0],
    time: new Date().toLocaleTimeString(),
  };

  const result: Record<string, any> = {};

  // Add all required variables
  for (const varName of requiredVars) {
    result[varName] = mockValues[varName] ?? `[${varName}]`;
  }

  // Add all optional variables
  for (const varName of optionalVars) {
    result[varName] = mockValues[varName] ?? `[${varName}]`;
  }

  return result;
}

/**
 * GET or POST /api/admin/email/templates/[key]/preview → the template rendered
 * with sample values for each of its variables. POST may send { name: value }
 * to use instead of the samples (the editor's preview sends what is typed).
 * The template preview posted, and the route only answered GET: every preview
 * failed with 405.
 */
async function preview(key: string, overrides: Record<string, unknown>) {
  try {
    const template = await prisma.emailTemplate.findUnique({
      where: { key },
      select: { name: true, description: true, category: true, variables: true, requiredVars: true },
    });
    if (!template) return NextResponse.json({ error: 'Template not found' }, { status: 404 });

    const optional = template.variables.filter((v) => !template.requiredVars.includes(v));
    const samples = getMockVariables(template.requiredVars, optional);
    // Only the template's own variables, as plain text.
    for (const [name, value] of Object.entries(overrides)) {
      if (name in samples && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')) {
        samples[name] = String(value).slice(0, 2000);
      }
    }
    const rendered = await renderTemplate(key, samples, { strict: false });
    return NextResponse.json(
      {
        subject: rendered.subject,
        html: rendered.htmlContent,
        text: rendered.textContent,
        // The older field names, for callers that read them.
        htmlContent: rendered.htmlContent,
        textContent: rendered.textContent,
        variables: rendered.variables,
        metadata: { name: template.name, category: template.category, description: template.description ?? '' },
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (error) {
    console.error(`Failed to preview template [${key}]:`, error);
    return NextResponse.json({ error: 'Failed to preview template' }, { status: 500 });
  }
}

const CLAIM = 'system_admin_portal:templates:read';

export async function GET(_request: NextRequest, { params }: { params: { key: string } }) {
  const auth = await requireAdmin(CLAIM);
  if (!auth.ok) return auth.error;
  return preview(params.key, {});
}

export async function POST(request: NextRequest, { params }: { params: { key: string } }) {
  // live: exempt — renders a preview; nothing stored changes
  const auth = await requireAdmin(CLAIM);
  if (!auth.ok) return auth.error;
  const body = (await request.json().catch(() => null)) as unknown;
  const overrides = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  return preview(params.key, overrides);
}
