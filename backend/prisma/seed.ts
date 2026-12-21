import 'dotenv/config';
import { Prisma, PrismaClient, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import {
  DEFAULT_SEQUENCE_TEMPLATES,
  DEFAULT_WARMUP_TEMPLATES,
} from '../src/services/autopilotPresets';
import {
  DEFAULT_BRAND_SETTINGS,
  normalizeStoredAttributes,
  type BrandSettingsData,
} from '../src/services/brandSettings';
import { ensureBuiltinBrandThemes } from '../src/services/systemSettings';

const prisma = new PrismaClient();

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function resolveWorkspaceBrand(): Promise<BrandSettingsData> {
  let stored = null;
  try {
    stored = await prisma.brandSettings.findUnique({ where: { id: 'default' } });
  } catch (err) {
    console.warn(
      '[Seed] Failed to query BrandSettings from database; falling back to defaults:',
      err instanceof Error ? err.message : err
    );
    return { ...DEFAULT_BRAND_SETTINGS };
  }
  if (!stored) {
    return { ...DEFAULT_BRAND_SETTINGS };
  }
  return {
    id: stored.id,
    brandName: stored.brandName,
    signatureText: stored.signatureText,
    whatsappNumber: stored.whatsappNumber,
    whatsappUrl: stored.whatsappUrl,
    contactEmail: stored.contactEmail,
    contactPhone: stored.contactPhone,
    websiteUrl: stored.websiteUrl,
    attributes: normalizeStoredAttributes(stored.attributes),
  };
}

async function main() {
  const brand = await resolveWorkspaceBrand();
  const brandDomain = brand.contactEmail.includes('@')
    ? brand.contactEmail.split('@')[1]
    : 'northwind-demo.com';

  const adminEmail = (process.env.SEED_ADMIN_EMAIL || `admin@${brandDomain}`).toLowerCase();
  const rawAdminPassword = process.env.SEED_ADMIN_PASSWORD?.trim();
  if (process.env.NODE_ENV === 'production' && (!rawAdminPassword || rawAdminPassword === 'ChangeMe123!')) {
    throw new Error('SEED_ADMIN_PASSWORD must be explicitly configured to a strong password in production.');
  }
  const adminPassword = rawAdminPassword || 'ChangeMe123!';
  const adminName = process.env.SEED_ADMIN_NAME || `${brand.brandName} Admin`;

  const passwordHash = await bcrypt.hash(adminPassword, 10);

  const admin = await prisma.user.upsert({
    where: { email: adminEmail },
    update: { name: adminName, role: UserRole.ADMIN },
    create: {
      email: adminEmail,
      name: adminName,
      passwordHash,
      role: UserRole.ADMIN,
    },
  });

  const existingList = await prisma.recipientList.findFirst({
    where: { name: 'Early Access Sandbox List' },
  });

  if (!existingList) {
    await prisma.recipientList.create({
      data: {
        name: 'Early Access Sandbox List',
        description: 'Sample contacts for sandbox verification',
        createdById: admin.id,
        contacts: {
          create: [
            {
              email: 'alice@example.com',
              firstName: 'Alice',
              lastName: 'Chen',
              company: 'Acme Labs',
              customData: { plan: 'pro' },
            },
            {
              email: 'bob@example.com',
              firstName: 'Bob',
              lastName: 'Miller',
              company: 'Northstar AI',
              customData: { plan: 'starter' },
            },
          ],
        },
      },
    });
  }

  for (const seqTpl of DEFAULT_SEQUENCE_TEMPLATES) {
    await prisma.sequenceTemplate.upsert({
      where: { slug: seqTpl.slug },
      update: {
        name: seqTpl.name,
        description: seqTpl.description,
        steps: seqTpl.steps as unknown as Prisma.InputJsonValue,
        isDefault: seqTpl.isDefault,
      },
      create: {
        slug: seqTpl.slug,
        name: seqTpl.name,
        description: seqTpl.description,
        steps: seqTpl.steps as unknown as Prisma.InputJsonValue,
        isDefault: seqTpl.isDefault,
      },
    });
  }

  for (const warmupTpl of DEFAULT_WARMUP_TEMPLATES) {
    await prisma.warmupTemplate.upsert({
      where: { slug: warmupTpl.slug },
      update: {
        name: warmupTpl.name,
        description: warmupTpl.description,
        schedule: warmupTpl.schedule as unknown as Prisma.InputJsonValue,
        isDefault: warmupTpl.isDefault,
      },
      create: {
        slug: warmupTpl.slug,
        name: warmupTpl.name,
        description: warmupTpl.description,
        schedule: warmupTpl.schedule as unknown as Prisma.InputJsonValue,
        isDefault: warmupTpl.isDefault,
      },
    });
  }

  await ensureBuiltinBrandThemes();

  console.log(`Seeded admin user: ${admin.email} (+ ${DEFAULT_SEQUENCE_TEMPLATES.length} sequence presets, ${DEFAULT_WARMUP_TEMPLATES.length} warm-up presets, 3 built-in brand themes)`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
