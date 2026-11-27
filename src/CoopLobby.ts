import type { CoopRole } from './CoopSession';
type ServerCard = {name: string; version: string; players: number; capacity: number; host: string; port: number};
type CoopEvent = {type: 'guest' | 'closed' | 'message'; connected?: boolean; payload?: unknown};
declare global {
  interface Window {
    coop?: {
      send(payload: unknown): void;
      request(request: {action: 'host' | 'query' | 'join' | 'leave'; host?: string; port?: number; name?: string}): Promise<unknown>;
      onEvent(listener: (event: CoopEvent) => void): () => void;
    };
  }
}
/** Experimental lobby: shared seed and poses, not a complete cooperative simulation. */
export function installCoopLobby(onRole: (role:CoopRole)=>void): void {
  const parent = document.querySelector('.menu-panel');
  if (!parent) return;
  const panel = document.createElement('details');
  panel.className = 'coop-lobby';
  panel.innerHTML = `
    <summary>Кооператив · 2 игрока · бета</summary>
    <p>Общий мир для двоих: игроки, книги, хрупкие опоры и события. Экспериментальный режим — проверка через Porthole на двух ПК ещё не выполнена.</p>
    <label>Название сервера <input data-name maxlength="64" value="Библиотека"></label>
    <label>Адрес <input data-host value="127.0.0.1" maxlength="253" spellcheck="false"></label>
    <label>TCP-порт <input data-port type="number" min="1" max="65535" value="27841"></label>
    <div class="coop-actions">
      <button type="button" data-create>Создать сервер</button>
      <button type="button" data-query>Обновить список</button>
      <button type="button" data-leave>Отключиться</button>
    </div>
    <div data-servers></div>
    <p data-status role="status" aria-live="polite"></p>
    <small>Porthole: примите TCP-порт у друга, затем обновите список. Это не каталог лобби Porthole.</small>`;
  parent.append(panel);
  const status = panel.querySelector<HTMLElement>('[data-status]')!;
  const cards = panel.querySelector<HTMLElement>('[data-servers]')!;
  const buttons = [...panel.querySelectorAll<HTMLButtonElement>('button')];
  const api = window.coop;
  if (!api) {
    status.textContent = 'Сетевые функции доступны в настольной версии игры.';
    buttons.forEach(button => button.disabled = true);
    return;
  }
  let connected = false;
  const input = (selector: string) => panel.querySelector<HTMLInputElement>(selector)!.value;
  const endpoint = () => ({host: input('[data-host]').trim(), port: Number(input('[data-port]'))});
  const run = async (action: () => Promise<void>) => {
    buttons.forEach(button => button.disabled = true);
    try { await action(); } catch (error) { status.textContent = `Ошибка: ${error instanceof Error ? error.message : String(error)}`; }
    finally { buttons.forEach(button => button.disabled = false); }
  };
  panel.querySelector('[data-create]')!.addEventListener('click', () => void run(async () => {
    if (connected) throw new Error('Сначала отключитесь от текущего сеанса');
    await api.request({action:'host', port:endpoint().port, name:input('[data-name]')});
    connected = true; onRole('host'); cards.replaceChildren();
    status.textContent = `Сервер создан. Откройте TCP-порт ${endpoint().port} в Porthole. Ожидание напарника — 1/2.`;
  }));
  panel.querySelector('[data-query]')!.addEventListener('click', () => void run(async () => {
    cards.replaceChildren(); status.textContent = 'Поиск сервера…';
    const server = await api.request({action:'query', ...endpoint()}) as ServerCard;
    const card = document.createElement('div');
    const title = document.createElement('p');
    // Server names are untrusted network input, never HTML.
    title.textContent = `${server.name} · ${server.players}/${server.capacity} · версия ${server.version}`;
    const join = document.createElement('button'); join.type = 'button';
    join.textContent = server.players >= server.capacity ? 'Сервер заполнен' : 'Подключиться';
    join.disabled = server.players >= server.capacity;
    join.addEventListener('click', () => void run(async () => {
      if (connected) throw new Error('Сначала отключитесь от текущего сеанса');
      join.disabled = true;
      try {
        await api.request({action:'join', host:server.host, port:server.port});
        connected = true; onRole('guest'); status.textContent = 'Соединение установлено — 2/2. Нажмите кнопку продолжения пути в меню.';
      } finally { join.disabled = false; }
    }));
    card.append(title, join); cards.append(card); status.textContent = 'Найден доступный сервер.';
  }));
  panel.querySelector('[data-leave]')!.addEventListener('click', () => void run(async () => {
    await api.request({action:'leave'}); connected = false; onRole(null); cards.replaceChildren(); status.textContent = 'Сеанс завершён.';
  }));
  api.onEvent(event => {
    if (event.type === 'closed') { connected = false; status.textContent = 'Соединение с хостом потеряно.'; }
    if (event.type === 'guest') status.textContent = event.connected ? 'Напарник подключился — 2/2. Можно продолжить путь.' : 'Напарник отключился. Ожидание — 1/2.';
  });
}
