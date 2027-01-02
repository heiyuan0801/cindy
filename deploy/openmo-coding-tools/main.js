(() => {
  const tool = globalThis.openMoCodingTool;
  const zh = (document.documentElement.lang || navigator.language || 'en').startsWith('zh');
  if (document.getElementById('refresh')) {
    const fields = {
      name: tool.name,
      guide: zh ? '1. 按官方说明安装命令行工具，确保可从终端运行。' : '1. Follow the official CLI setup instructions and add the command to PATH.',
      link: tool.docs,
      auth: zh ? '2. 在终端运行以下命令，选择官方账号登录。' : '2. Run this in your terminal and sign in with your account.',
      login: tool.login,
      notice: zh ? '3. 重新检测后，在本机项目的模型选择器中选择这个引擎。它可以修改文件和执行命令。权限与费用以该工具账号为准。' :
        '3. Check again, then select this engine in your local project. It can edit files and run commands. Access and billing follow your account with the tool.',
      refresh: zh ? '重新检测' : 'Check again',
    };
    for (const [id, value] of Object.entries(fields)) document.getElementById(id).textContent = value;
  }
  let run;
  const refresh = () => {
    if (run) return run;
    run = (async () => {
      const status = document.getElementById('status');
      try {
        const response = await cindy.node.request({ method: 'coding/status', params: {}, timeoutMs: 8000 });
        if (!response.ok) throw new Error();
        const available = response.result.available === true;
        const message = zh ? '未找到 ' + tool.command + '。请安装后登录并重新检测。' :
          'Install ' + tool.command + ' on PATH, sign in and check again.';
        const stored = await fetch('/harnesses', {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ harnesses: [{ id: tool.id, available, ...(!available && { reason: 'not-installed', message }) }] }),
        });
        if (!stored.ok) throw new Error();
        if (status) status.textContent = available
          ? (zh ? '已检测到命令。请在官方工具中确认账号。' : 'CLI found. Confirm your account in the official tool.')
          : message;
      } catch {
        if (status) status.textContent = zh ? '检测失败，请检查插件权限后重试。' : 'Check plugin permissions and try again.';
      }
    })().finally(() => { run = undefined; });
    return run;
  };
  cindy.onHostMessage?.(message => {
    if (message.type === 'harnesses-refresh-requested') void refresh();
  });
  document.getElementById('refresh')?.addEventListener('click', refresh);
  void refresh();
})();
