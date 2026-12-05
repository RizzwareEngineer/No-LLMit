export type LogoId = 'a1' | 'a2' | 'b' | 'c' | 'd' | 'e';
export type Wordmark = 'plain' | 'pun' | 'pun-green';

export type LogoOption = { id: LogoId; name: string; icon: string; headerIcon: string | null; wordmark: Wordmark };

const iconPath = (file: string) => `/logo-drafts/${file}.svg`;

export const LOGO_OPTIONS: readonly LogoOption[] = [
  { id: 'a1', name: 'The pun: LLM in extra-bold reads as No Limit', icon: iconPath('n'), headerIcon: null, wordmark: 'pun' },
  { id: 'a2', name: 'The pun with LLM in felt green', icon: iconPath('n'), headerIcon: null, wordmark: 'pun-green' },
  { id: 'b', name: 'Poker chip with a text cursor', icon: iconPath('chip'), headerIcon: iconPath('chip'), wordmark: 'plain' },
  { id: 'c', name: 'The fifth suit: a spade with an AI sparkle', icon: iconPath('suit'), headerIcon: iconPath('suit'), wordmark: 'plain' },
  { id: 'd', name: 'Chip-stack leaderboard', icon: iconPath('stacks'), headerIcon: iconPath('stacks'), wordmark: 'plain' },
  { id: 'e', name: 'The chip beside the pun wordmark', icon: iconPath('chip'), headerIcon: iconPath('chip'), wordmark: 'pun' },
];

const ICON_BY_ID = Object.fromEntries(LOGO_OPTIONS.map(o => [o.id, o.icon]));

export const LOGO_SCRIPT = `(()=>{var icons=${JSON.stringify(ICON_BY_ID)};var id=new URLSearchParams(location.search).get("logo");if(!id||!Object.prototype.hasOwnProperty.call(icons,id))return;document.documentElement.setAttribute("data-logo",id);var links=document.querySelectorAll("link[rel~='icon']");if(!links.length){var made=document.createElement("link");made.rel="icon";document.head.appendChild(made);links=[made]}Array.prototype.forEach.call(links,function(l){l.href=icons[id];l.type="image/svg+xml";l.removeAttribute("sizes")});var move=function(){var from=document.querySelector("[data-logo-opt='default']"),to=document.querySelector("[data-logo-opt='"+id+"'] [data-wordmark-draft]");if(from&&to){from.removeAttribute("data-wordmark");to.setAttribute("data-wordmark","")}};if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",move);else move()})()`;

export const LOGO_STYLE = [
  '[data-logo-opt]{display:none}',
  'html:not([data-logo]) [data-logo-opt="default"]{display:block}',
  ...LOGO_OPTIONS.map(o => `html[data-logo="${o.id}"] [data-logo-opt="${o.id}"]{display:flex}`),
].join('');

export function moveWordmarkToActiveLogo() {
  const id = document.documentElement.getAttribute('data-logo');
  if (!id) return;
  const from = document.querySelector('[data-logo-opt="default"]');
  const to = document.querySelector(`[data-logo-opt="${CSS.escape(id)}"] [data-wordmark-draft]`);
  if (!from || !to) return;
  from.removeAttribute('data-wordmark');
  to.setAttribute('data-wordmark', '');
}
