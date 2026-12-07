import { readFileSync } from "node:fs";
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const OFF_SCALE = "\\b(text-\\[|text-(xs|sm|base|lg|xl|[2-9]xl|fine)\\b|font-(thin|extralight|light|medium|extrabold|black)\\b|font-\\[)";
const WIN_LOSS = "15,\\s*123,\\s*108|200,\\s*50,\\s*50|224,\\s*62,\\s*62|#0f7b6c|#c83232|#e03e3e|\\b(text|border)-(green|emerald)-[0-9]|\\bbg-(green|emerald)-(50|100)\\b";
const WIN_LOSS_MESSAGE = "Win and loss colours come from var(--win) and var(--loss) (WIN, LOSS, netColor), with color-mix tints for backgrounds.";
const TYPE_SCALE = [
  { selector: `Literal[value=/${OFF_SCALE}/]`, message: "Text size and weight come from the type scale: text-small|body|lead|title|display and font-normal|semibold|bold." },
  { selector: `TemplateElement[value.raw=/${OFF_SCALE}/]`, message: "Text size and weight come from the type scale: text-small|body|lead|title|display and font-normal|semibold|bold." },
  { selector: `Literal[value=/${WIN_LOSS}/i]`, message: WIN_LOSS_MESSAGE },
  { selector: `TemplateElement[value.raw=/${WIN_LOSS}/i]`, message: WIN_LOSS_MESSAGE },
  { selector: "MemberExpression[object.name='TYPE'][property.name='fine']", message: "The 11px size is gone: use TYPE.small." },
  { selector: "Property[key.name='fontSize'][value.type='Literal'][value.raw=/^[0-9]/]", message: "No raw font size: use a type scale class or a TYPE value." },
  { selector: "Property[key.name='fontWeight']", message: "No raw font weight: use font-normal|semibold|bold." },
  { selector: "JSXAttribute[name.name='fontWeight'][value.expression.value!=/^(400|600|700)$/]", message: "Three weights only: 400, 600 and 700." },
];
const NO_ITALIC = [
  { selector: "Literal[value=/\\bitalic\\b/]", message: "Italic is only for model reasoning text (ReasoningPanel)." },
  { selector: "TemplateElement[value.raw=/\\bitalic\\b/]", message: "Italic is only for model reasoning text (ReasoningPanel)." },
];

const NUMBER_CLASS = "(?<![\\w\\-[\\]\\x2F.])-?(?:[a-z0-9@-]+:)*-?(?:m|p|gap|space)(?:[xytrblse])?(?:-[xy])?-(?!0(?![\\d.]))\\d+(?:\\.\\d+)?(?![\\w.[])";
const PX_CLASS = "(?<![\\w\\-[])-?(?:[a-z0-9@-]+:)*-?(?:m|p|gap|space)(?:[xytrblse])?(?:-[xy])?-\\[[^\\]]*(?<![\\d.])(?:[1-9]\\d*|\\d*\\.\\d+)px[^\\]]*\\]";
const SPACE_KEY = "^(margin|padding|gap|rowGap|columnGap)(Top|Bottom|Left|Right|Inline|Block)?$";
const PX = "(?<![\\d.])(?:[1-9]\\d*|\\d*\\.\\d+)px";
const SPACING_MESSAGE = "Spacing comes from the scale: m-s1, p-s3, gap-s2 and so on, never a bare number or a px value.";
const SPACING = [
  { selector: `Literal[value=/${NUMBER_CLASS}/]`, message: SPACING_MESSAGE },
  { selector: `TemplateElement[value.raw=/${NUMBER_CLASS}/]`, message: SPACING_MESSAGE },
  { selector: `Literal[value=/${PX_CLASS}/]`, message: SPACING_MESSAGE },
  { selector: `TemplateElement[value.raw=/${PX_CLASS}/]`, message: SPACING_MESSAGE },
];
const INLINE_SPACING = [
  { selector: `Property[key.name=/${SPACE_KEY}/][value.type='Literal'][value.raw=/^-?\\d/]`, message: SPACING_MESSAGE },
  { selector: `Property[key.name=/${SPACE_KEY}/][value.type='UnaryExpression'][value.argument.type='Literal']`, message: SPACING_MESSAGE },
  { selector: `Property[key.name=/${SPACE_KEY}/][value.type='Literal'][value.value=/${PX}/]`, message: SPACING_MESSAGE },
  { selector: `Property[key.name=/${SPACE_KEY}/] > TemplateLiteral > TemplateElement[value.raw=/${PX}/]`, message: SPACING_MESSAGE },
];

const LOCALE_MESSAGE = "Format numbers in en-US, never in the browser's locale.";
const ONE_NAME = "^\\s*(ALL IN|All in)\\b|Hand #|BB\\x2F100|BB per 100|All-in adj";
const ONE_NAME_MESSAGE = "One name for each thing: ALL-IN, Hand 1, bb/100 and All-in EV.";
const SOURCE = [
  { selector: "CallExpression[callee.property.name='toLocaleString'][arguments.length=0]", message: LOCALE_MESSAGE },
  { selector: "CallExpression[callee.property.name='toLocaleString'][arguments.0.type='Identifier'][arguments.0.name='undefined']", message: LOCALE_MESSAGE },
  { selector: "CallExpression[callee.property.name='toLocaleString'][arguments.0.type='ArrayExpression']", message: LOCALE_MESSAGE },
  { selector: ":matches(NewExpression, CallExpression)[callee.object.name='Intl'][callee.property.name='NumberFormat']:not([arguments.0.value=/^en(-US)?$/])", message: LOCALE_MESSAGE },
  { selector: "JSXOpeningElement[name.name='NumberFlow']:not(:has(JSXAttribute[name.name='locales'][value.value='en-US']))", message: 'Every NumberFlow names locales="en-US".' },
  { selector: "NewExpression[callee.name='IntersectionObserver'] > :function > ArrayPattern.params", message: "Read an IntersectionObserver batch by its latest entry (intersectingNow), never its first." },
  { selector: "NewExpression[callee.name='IntersectionObserver'] > :function MemberExpression[computed=true][property.value=0]", message: "Read an IntersectionObserver batch by its latest entry (intersectingNow), never its first." },
  { selector: `Literal[value=/${ONE_NAME}/]`, message: ONE_NAME_MESSAGE },
  { selector: `TemplateElement[value.raw=/${ONE_NAME}/]`, message: ONE_NAME_MESSAGE },
  { selector: `JSXText[value=/${ONE_NAME}/]`, message: ONE_NAME_MESSAGE },
];

const WIDTH_MESSAGE = "Phone or desktop comes from layout.ts (DESK, PHONE), never a tablet width or a width test of its own.";
const WIDTH = "\\b76[78]px\\b|\\(m(ax|in)-width:\\s*\\d";
const NO_WIDTH_TEST = [
  { selector: `Literal[value=/${WIDTH}/]`, message: WIDTH_MESSAGE },
  { selector: `TemplateElement[value.raw=/${WIDTH}/]`, message: WIDTH_MESSAGE },
  { selector: "BinaryExpression[operator=/^[<>]=?$/][left.name='innerWidth'][right.type='Literal']", message: WIDTH_MESSAGE },
  { selector: "BinaryExpression[operator=/^[<>]=?$/][left.property.name='innerWidth'][right.type='Literal']", message: WIDTH_MESSAGE },
];

const TAGLINE = /export const TAGLINE = '([^']+)';/.exec(readFileSync(new URL("./src/lib/copy.ts", import.meta.url), "utf8"))[1]
  .replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\//g, "\\x2F");
const TAGLINE_MESSAGE = "The tagline lives in copy.ts: import TAGLINE.";
const TAGLINE_ONCE = [
  { selector: `Literal[value=/${TAGLINE}/]`, message: TAGLINE_MESSAGE },
  { selector: `TemplateElement[value.raw=/${TAGLINE}/]`, message: TAGLINE_MESSAGE },
  { selector: `JSXText[value=/${TAGLINE}/]`, message: TAGLINE_MESSAGE },
];

const OFFLINE = [
  { selector: "CallExpression[callee.name='fetch']", message: "The share picture renders offline: read local files, never fetch." },
  { selector: "Literal[value=/^https?:/]", message: "The share picture renders offline: no remote URL." },
  { selector: "TemplateElement[value.raw=/^https?:/]", message: "The share picture renders offline: no remote URL." },
];

const TOKEN_LITERAL = "rgba\\(15, 15, 15, 0\\.1\\) 0px 0px 0px 1px, rgba\\(15, 15, 15, 0\\.(1\\) 0px 2px 4px|2\\) 0px 3px 8px)|0\\.22,\\s*1,\\s*0\\.36,\\s*1";
const TOKENS_MESSAGE = "Shadows and the easing curve live in lib/tokens.ts: import SHADOW, TIP_SHADOW, EASE or EASE_CURVE.";
const TOKENS = [
  { selector: `Literal[value=/${TOKEN_LITERAL}/]`, message: TOKENS_MESSAGE },
  { selector: `TemplateElement[value.raw=/${TOKEN_LITERAL}/]`, message: TOKENS_MESSAGE },
  { selector: "ArrayExpression[elements.length=4][elements.0.value=0.22][elements.1.value=1][elements.2.value=0.36][elements.3.value=1]", message: TOKENS_MESSAGE },
  { selector: "CallExpression[arguments.length=4][arguments.0.value=0.22][arguments.1.value=1][arguments.2.value=0.36][arguments.3.value=1]", message: TOKENS_MESSAGE },
];

const PALETTE_LITERAL = "rgb\\(55,\\s*53,\\s*47\\)|rgba\\(55,\\s*53,\\s*47,\\s*0?\\.72\\)";
const PALETTE_MESSAGE = "The ink colours live in lib/tokens.ts: import TEXT or MUTED (TEXT_RGB or MUTED_RGBA where the string itself is read).";
const WIN_LOSS_NAME = "var\\(--(win|loss)\\)";
const WIN_LOSS_NAME_MESSAGE = "The win and loss colours live in lib/tokens.ts: import WIN or LOSS from '@/lib/tokens'.";
const WIN_LOSS_NAMES = [
  { selector: `Literal[value=/${WIN_LOSS_NAME}/]`, message: WIN_LOSS_NAME_MESSAGE },
  { selector: `TemplateElement[value.raw=/${WIN_LOSS_NAME}/]`, message: WIN_LOSS_NAME_MESSAGE },
];
const PALETTE = [
  { selector: `Literal[value=/${PALETTE_LITERAL}/]`, message: PALETTE_MESSAGE },
  { selector: `TemplateElement[value.raw=/${PALETTE_LITERAL}/]`, message: PALETTE_MESSAGE },
  ...WIN_LOSS_NAMES,
];

const restrict = (...sets) => ["error", ...sets.flat(2)];
const SITE = [SOURCE, NO_WIDTH_TEST, TAGLINE_ONCE, TOKENS, PALETTE];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  { linterOptions: { reportUnusedDisableDirectives: "error" } },
  { files: ["src/**/*.ts"], ignores: ["src/**/*.test.*"], rules: { "no-restricted-syntax": restrict(TYPE_SCALE, NO_ITALIC, SPACING, SITE) } },
  { files: ["src/**/*.tsx"], ignores: ["src/**/*.test.*"], rules: { "no-restricted-syntax": restrict(TYPE_SCALE, NO_ITALIC, SPACING, INLINE_SPACING, SITE) } },
  { files: ["src/components/ReasoningPanel.tsx"], rules: { "no-restricted-syntax": restrict(TYPE_SCALE, SPACING, INLINE_SPACING, SITE) } },
  { files: ["src/components/About.tsx", "src/components/TableMotion.tsx", "src/components/StatsPanel.tsx", "src/components/TableFelt.tsx", "src/components/about/content.tsx", "src/components/about/dataset.tsx"], rules: { "no-restricted-syntax": restrict(TYPE_SCALE, NO_ITALIC, SITE) } },
  { files: ["src/app/opengraph-image.tsx"], rules: { "no-restricted-syntax": restrict(SITE, OFFLINE) } },
  { files: ["src/lib/copy.ts"], rules: { "no-restricted-syntax": restrict(TYPE_SCALE, NO_ITALIC, SPACING, SOURCE, NO_WIDTH_TEST, TOKENS, PALETTE) } },
  { files: ["src/lib/layout.ts"], rules: { "no-restricted-syntax": restrict(TYPE_SCALE, NO_ITALIC, SPACING, SOURCE, TAGLINE_ONCE, TOKENS, PALETTE) } },
  { files: ["src/lib/tokens.ts"], rules: { "no-restricted-syntax": restrict(TYPE_SCALE, NO_ITALIC, SPACING, SOURCE, NO_WIDTH_TEST, TAGLINE_ONCE) } },
  { files: ["src/components/LandingFill.tsx", "src/components/PhoneTiles.tsx"], rules: { "no-restricted-syntax": restrict(TYPE_SCALE, NO_ITALIC, SPACING, INLINE_SPACING, SOURCE, NO_WIDTH_TEST, TAGLINE_ONCE, WIN_LOSS_NAMES) } },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
