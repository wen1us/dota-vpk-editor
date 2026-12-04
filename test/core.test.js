const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it } = require('node:test');

const {
  getDotaPaths,
  createPakBackup,
  findNpcContentFolder,
  getNpcFolder,
  isEditableNpcTextFile,
  listPakFiles,
  normalizePreferencePath,
  normalizeUserPreferences,
  normalizeVpkPath,
  parseBackupName,
  sortBackupsNewestFirst,
} = require('../src/core');

describe('getDotaPaths', () => {
  it('resolves Dota pak path from a selected Steam root', () => {
    const paths = getDotaPaths('D:\\Steam');

    assert.equal(
      paths.pakDir,
      'D:\\Steam\\steamapps\\common\\dota 2 beta\\game\\dota'
    );
    assert.equal(
      paths.pakFile,
      'D:\\Steam\\steamapps\\common\\dota 2 beta\\game\\dota\\pak01_dir.vpk'
    );
    assert.equal(paths.targetVpkDirectory, 'scripts/npc/');
  });
});

describe('getNpcFolder', () => {
  it('resolves the editable npc folder below a chosen extraction folder', () => {
    assert.equal(
      getNpcFolder('D:\\DotaNpcWork'),
      'D:\\DotaNpcWork\\scripts\\npc'
    );
  });
});

describe('findNpcContentFolder', () => {
  it('uses scripts/npc when VPKEdit preserves the full path', async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'npc-full-'));
    const npc = path.join(root, 'scripts', 'npc');
    await fs.promises.mkdir(npc, { recursive: true });
    await fs.promises.writeFile(path.join(npc, 'npc_heroes.txt'), '');

    assert.equal(findNpcContentFolder(root), npc);
  });

  it('uses the chosen extraction folder when VPKEdit extracts directory contents directly', async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'npc-direct-'));
    await fs.promises.mkdir(path.join(root, 'heroes'), { recursive: true });
    await fs.promises.writeFile(path.join(root, 'npc_heroes.txt'), '');

    assert.equal(findNpcContentFolder(root), root);
  });
});

describe('normalizeVpkPath', () => {
  it('normalizes Windows separators to VPK separators', () => {
    assert.equal(
      normalizeVpkPath('scripts\\npc\\npc_heroes.txt'),
      'scripts/npc/npc_heroes.txt'
    );
  });

  it('removes leading slash characters', () => {
    assert.equal(normalizeVpkPath('/scripts/npc/'), 'scripts/npc/');
  });
});

describe('user preferences', () => {
  it('trims remembered paths and removes trailing separators', () => {
    assert.equal(normalizePreferencePath('  D:\\Steam\\\\  '), 'D:\\Steam');
    assert.equal(normalizePreferencePath('  D:\\NpcWork\\  '), 'D:\\NpcWork');
  });

  it('keeps only supported remembered path fields', () => {
    assert.deepEqual(
      normalizeUserPreferences({
        steamRoot: ' D:\\Steam\\ ',
        workRoot: ' D:\\NpcWork\\ ',
        unexpected: 'ignored',
      }),
      {
        steamRoot: 'D:\\Steam',
        workRoot: 'D:\\NpcWork',
      }
    );
  });
});

describe('isEditableNpcTextFile', () => {
  const root = path.join(os.tmpdir(), 'npc-work');

  it('allows txt files inside scripts/npc', () => {
    const file = path.join(root, 'scripts', 'npc', 'npc_units.txt');

    assert.equal(isEditableNpcTextFile(root, file), true);
  });

  it('rejects files outside scripts/npc', () => {
    const file = path.join(root, 'scripts', 'items', 'items.txt');

    assert.equal(isEditableNpcTextFile(root, file), false);
  });

  it('rejects non txt files inside scripts/npc', () => {
    const file = path.join(root, 'scripts', 'npc', 'image.png');

    assert.equal(isEditableNpcTextFile(root, file), false);
  });
});

describe('backup parsing', () => {
  it('parses timestamped backup names', () => {
    assert.deepEqual(parseBackupName('pak01_backup_20260613_182841'), {
      name: 'pak01_backup_20260613_182841',
      timestamp: '20260613_182841',
    });
  });

  it('sorts newest backup first', () => {
    const backups = [
      { name: 'pak01_backup_20260613_182841', timestamp: '20260613_182841' },
      { name: 'pak01_backup_20260613_190101', timestamp: '20260613_190101' },
    ];

    assert.deepEqual(sortBackupsNewestFirst(backups).map((b) => b.name), [
      'pak01_backup_20260613_190101',
      'pak01_backup_20260613_182841',
    ]);
  });
});

describe('createPakBackup', () => {
  it('copies only pak01 VPK files into a timestamped backup folder', async () => {
    const pakDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pak-backup-source-'));
    const backupRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pak-backup-target-'));
    await fs.promises.writeFile(path.join(pakDir, 'pak01_dir.vpk'), 'dir');
    await fs.promises.writeFile(path.join(pakDir, 'pak01_000.vpk'), 'chunk');
    await fs.promises.writeFile(path.join(pakDir, 'pak02_dir.vpk'), 'other');

    const backup = await createPakBackup(
      { pakDir, backupRoot },
      new Date('2026-06-18T12:34:56')
    );

    assert.match(backup.name, /^pak01_backup_20260618_123456_[0-9a-f]{32}$/);
    assert.deepEqual(parseBackupName(backup.name), { name: backup.name, timestamp: '20260618_123456' });
    assert.equal(backup.path, path.join(backupRoot, backup.name));
    assert.deepEqual(
      fs.readdirSync(backup.path).sort(),
      ['manifest.json', 'pak01_000.vpk', 'pak01_dir.vpk']
    );
    assert.equal(fs.readFileSync(path.join(backup.path, 'pak01_dir.vpk'), 'utf8'), 'dir');
    assert.equal(fs.existsSync(path.join(backup.path, 'pak02_dir.vpk')), false);
  });
});

describe('listPakFiles', () => {
  it('returns only pak01 VPK files in stable order', async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pak-files-'));
    await fs.promises.writeFile(path.join(root, 'pak01_dir.vpk'), '');
    await fs.promises.writeFile(path.join(root, 'pak01_000.vpk'), '');
    await fs.promises.writeFile(path.join(root, 'pak02_dir.vpk'), '');
    await fs.promises.writeFile(path.join(root, 'readme.txt'), '');

    assert.deepEqual(listPakFiles(root), ['pak01_000.vpk', 'pak01_dir.vpk']);
  });
});
