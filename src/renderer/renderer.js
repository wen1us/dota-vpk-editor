const state = {
  busy: false,
  current: null,
  appInfo: null,
};

const $ = (id) => document.getElementById(id);

function log(message) {
  const el = $('log');
  const time = new Date().toLocaleTimeString();
  el.textContent = `[${time}] ${message}\n${el.textContent}`;
}

function setBusy(busy) {
  state.busy = busy;
  document.querySelectorAll('button').forEach((button) => {
    button.disabled = busy;
  });
}

async function run(label, action) {
  try {
    setBusy(true);
    log(`${label}...`);
    state.current = await action();
    render(state.current);
    log(`${label}完成`);
  } catch (error) {
    log(`${label}失败：${error.message}`);
  } finally {
    setBusy(false);
  }
}

function render(nextState) {
  $('cliStatus').textContent = nextState.cliReady ? 'VPKEdit CLI 已就绪' : '缺少 vpkeditcli.exe';
  $('cliStatus').className = nextState.cliReady ? 'status-pill ready' : 'status-pill missing';
  $('steamPath').textContent = nextState.steamRoot || '还没有选择 Steam 文件夹';
  $('workRoot').textContent = nextState.workRoot;
  $('pakPath').textContent = nextState.paths?.pakFile || 'pak01_dir.vpk 路径会显示在这里';

  renderFiles(nextState.files || []);
  renderBackups(nextState.backups || []);
}

function renderFiles(files) {
  const list = $('fileList');
  if (files.length === 0) {
    list.innerHTML = '<div class="empty">解压后这里会列出 scripts/npc 下的文件。</div>';
    return;
  }

  list.replaceChildren(...files.map((file) => {
    const row = document.createElement('div');
    row.className = 'file-row';
    const label = document.createElement('span');
    label.textContent = file.relativePath;
    const action = document.createElement(file.editable ? 'button' : 'span');
    action.className = file.editable ? 'mini-btn' : 'tag';
    action.textContent = file.editable ? '编辑' : '只读';
    if (file.editable) action.addEventListener('click', () => {
      run('调用 Notepad', () => window.dotaVpk.openNotepad(file.fullPath).then(() => state.current));
    });
    row.append(label, action);
    return row;
  }));
}

function showModal(title, html) {
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = html;
  $('modalBackdrop').hidden = false;
}

function hideModal() {
  $('modalBackdrop').hidden = true;
}

function showGuide() {
  showModal(
    '使用说明',
    `<ol>
      <li>选择 Steam 根目录，工具会自动定位 Dota 2 的 pak01_dir.vpk。</li>
      <li>选择解压位置，后续启动会默认使用上一次选择。</li>
      <li>每次解压都会新建专用子目录，之前的文件不会被覆盖。请在最新解压结果里编辑，不要移除原有文件。</li>
      <li>需要长期备份时，先点“创建备份”。旧版无校验清单的备份不支持自动恢复。</li>
      <li>确认修改后点击“保存并打包回去”。</li>
    </ol>`
  );
}

function showVersion() {
  const info = state.appInfo || {};
  showModal(
    '版本说明',
    `<dl>
      <dt>当前版本</dt>
      <dd>${info.version || '1.0.0'}</dd>
      <dt>本版更新</dt>
      <dd>第一版所有的功能。</dd>
      <dt>备份策略</dt>
      <dd>只有点击“创建备份”才会备份 pak01*.vpk。</dd>
      <dt>开源致谢</dt>
      <dd>感谢 VPKEdit 和 Animal Island UI 两个开源项目。</dd>
      <dt>开源协议</dt>
      <dd>本软件基于 MIT License 开源，第三方项目协议见 THIRD_PARTY_NOTICES.md。</dd>
    </dl>`
  );
}

function renderBackups(backups) {
  const list = $('backupList');
  if (backups.length === 0) {
    list.innerHTML = '<div class="empty">还没有备份。</div>';
    return;
  }

  list.innerHTML = backups
    .map(
      (backup) => backup.restorable
        ? `<div class="backup-row"><span>${backup.name}</span><button class="mini-btn restore" data-restore="${backup.name}">恢复</button></div>`
        : `<div class="backup-row"><span>${backup.name}</span><span class="tag">无校验清单</span></div>`
    )
    .join('');

  list.querySelectorAll('[data-restore]').forEach((button) => {
    button.addEventListener('click', () => {
      const backupName = button.dataset.restore;
      run(`恢复 ${backupName}`, () => window.dotaVpk.restoreBackup(backupName));
    });
  });
}

$('chooseSteam').addEventListener('click', () => run('选择 Steam 文件夹', window.dotaVpk.chooseSteam));
$('chooseWorkRoot').addEventListener('click', () => run('选择解压位置', window.dotaVpk.chooseWorkRoot));
$('extractNpc').addEventListener('click', () => run('解压 scripts/npc', window.dotaVpk.extractNpc));
$('openFolder').addEventListener('click', () => run('打开工作文件夹', () => window.dotaVpk.openNpcFolder().then(() => state.current)));
$('savePak').addEventListener('click', () => run('保存并打包回 pak01_dir.vpk', window.dotaVpk.saveToPak));
$('createBackup').addEventListener('click', () => run('创建备份', window.dotaVpk.createBackup));
$('showGuide').addEventListener('click', showGuide);
$('showVersion').addEventListener('click', showVersion);
$('closeModal').addEventListener('click', hideModal);
$('modalBackdrop').addEventListener('click', (event) => {
  if (event.target === $('modalBackdrop')) {
    hideModal();
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    hideModal();
  }
});

Promise.all([window.dotaVpk.getAppInfo(), window.dotaVpk.getState()]).then(([appInfo, nextState]) => {
  state.appInfo = appInfo;
  state.current = nextState;
  render(nextState);
  log('界面已启动');
});
