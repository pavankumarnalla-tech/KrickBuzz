import '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { DEMO_ROSTER_PLAYERS } from '../src/data/demoRoster.js';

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

  await prisma.$transaction(
    DEMO_ROSTER_PLAYERS.map((player) =>
      prisma.player.upsert({
        where: { id: player.id },
        update: {
          name: player.name,
          role: player.role,
          battingOrder: player.battingOrder,
          isFictional: player.isFictional,
        },
        create: player,
      })
    )
  );

  return demoMatch;
}

const isDirectRun = process.argv[1]?.endsWith('seed.js');
if (isDirectRun) {
  seedDemoMatch()
    .then((match) => {
      console.log(
        `Seeded demo match & ${DEMO_ROSTER_PLAYERS.length} fictional players: id=${match.id}, title="${match.title}"`
      );
    })
    .catch((err) => {
      console.error('Seed failed:', err.message);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
