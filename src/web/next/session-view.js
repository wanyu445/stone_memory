function requestAccessToken(message) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'shell-dialog access-dialog';
    dialog.setAttribute('aria-labelledby', 'access-title');
    dialog.innerHTML = `<form method="dialog" autocomplete="off">
      <h2 id="access-title">登录磐石记忆</h2>
      <label>Web 访问令牌<input type="password" autocomplete="off" required autofocus></label>
      <p class="shell-note">正式服务 · 此设备登录有效期为 30 天。</p>
      <p role="alert"></p>
      <footer><button type="button">取消</button><button type="submit">登录</button></footer>
    </form>`;
    const input = dialog.querySelector('input');
    dialog.querySelector('[role=alert]').textContent = message;
    dialog.querySelector('button').onclick = () => dialog.close();
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      if (input.value.trim()) dialog.close('submit');
      else input.value = '';
    };
    dialog.onclose = () => {
      const token = dialog.returnValue === 'submit' ? input.value.trim() : null;
      input.value = '';
      dialog.remove();
      resolve(token);
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}
