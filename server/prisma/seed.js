import '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';

export async function seedDemoMatch() {
  const demoMatch = await prisma.match.upsert({
    where: { id: 'demo' },
    update: {},
    create: {
      id: 'demo',
      title: 'Southern Strikers vs Northern Capitals (Demo)',
      teamA: 'Southern Strikers',
      teamB: 'Northern Capitals',
      status: 'UPCOMING',
    },
  });

  return demoMatch;
}

async function main() {
  const match = await seedDemoMatch();
  console.log(`Seeded demo match: id=${match.id}, title="${match.title}", status=${match.status}`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err.message);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
