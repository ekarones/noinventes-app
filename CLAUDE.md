# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

**No inventes** (formerly Monatekeda, then Stockly) is a point-of-sale and inventory app for retail businesses. It runs against
a **multitenant** Laravel API at `https://app.noinventes.com/api/mobile` (`src/api/config.ts`).
One fixed host serves N stores. Every request, login included, carries `X-Tenant: <subdomain>`,
and without it the server returns `400`. The user types the subdomain on the login screen. One
login leads to **two interfaces**, chosen by `user.role`:

- **Seller**: the POS. Catalog, cart, checkout, sales history and stats, all scoped to the
  seller's fixed branch.
- **Admin**: global management. Dashboard, all sales (receipt / cancel / trash), the master
  catalog (products, images, variations, categories, tags, attributes), branches, users,
  company data, suppliers and purchase orders, low stock, and Culqi payment links. An admin can
  also enter **"modo venta"**, which mounts the whole seller navigator. That's
  `PosModeContext` with `isAdminPos`, and `PosBranchContext` picks which branch the sale goes to.

The server returns `403` when an admin calls a seller endpoint or a seller calls an admin one.
Cross-cutting features: SUNAT e-invoicing (emit/void boletas and facturas, DNI/RUC autofill),
Bluetooth thermal printing (receipts and labels), a support chat FAB, and plan gating per
tenant.

Reference docs in the repo: `guia-app.md` (what each screen shows, in Spanish), `doc-mobile.md`
(older API contract, written before multitenancy; its "No tocar" guarantees still apply) and
`culqi-payment-links-backend.md` (backend spec for payment links).

## Stack and commands

Expo SDK **58** + React Native 0.88 + React 19.3 + TypeScript 6. Navigation is
`@react-navigation` (bottom tabs + native-stack). The typeface is Nunito, loaded in `App.tsx`.

```bash
npm start          # Metro + Expo dev server
npm run android    # expo start --android
npx tsc --noEmit   # type-check; there is NO lint and NO test runner
```

- **AGENTS.md:** Expo APIs change between versions. Read the versioned docs
  (https://docs.expo.dev/versions/v58.0.0/) before touching Expo APIs or native modules.
- Install native deps with `npx expo install <pkg>` so versions stay SDK-compatible.
- This is a Windows machine with no Java or Android Studio, so local native builds don't work.
  APKs come from **EAS** (`eas.json`: `development` = dev client APK, `preview` = APK,
  `production` = app bundle). `appVersionSource: remote` with `autoIncrement`, so
  `versionCode` is managed by EAS. Bump `expo.version` in `app.json` by hand.
- **Expo Go is only partly supported.** `react-native-bluetooth-classic` (printing) and
  `expo-media-library` (save QR to gallery) aren't in Expo Go. Both are loaded with guarded
  `require`s and the UI hides or degrades the feature (`isPrinterSupported`, `ProductQrModal`).
  Keep any new native-only module behind the same kind of guard.
- `patch-package` runs on `postinstall`. `patches/` re-enables `buildConfig` for
  bluetooth-classic, because AGP 9 dropped it. Re-check the patch when upgrading that library
  or the SDK.

## Architecture

### Network layer: `src/api/`

- `client.ts` / `apiRequest` is the only way to make requests. It throws a typed `ApiError`
  (`status`, Laravel field `errors`, `upgradeRequired`/`feature`). Its `message` is already
  user-facing and in Spanish (it prefers the server message, then the first validation error),
  so show it as is.
- Host and WAF workarounds that are easy to break:
  - Mutations always send a JSON body (even `{}`) with `Content-Type`. Without one,
    ModSecurity returns 406.
  - **PUT/DELETE are tunneled as POST** with `X-HTTP-Method-Override`, because the host strips
    real PUT/DELETE. Multipart updates POST with a `_method=PUT` form field instead.
  - The token goes out as `Authorization: Bearer` **and** `X-Auth-Token`, because the host has
    stripped `Authorization` before.
  - A `FormData` body passes through untouched. Never set `Content-Type` for uploads.
- `session.ts` keeps the token and tenant in memory, attached synchronously by the client. It
  also holds the global handlers that `AuthContext` registers:
  - **401** on a session-token request signs the user out. Login, `/me` and logout pass an
    explicit `token`, so they don't trigger it.
  - **404** probes `/me`. If that also 404s, the tenant is suspended (kill switch), and
    `TenantSuspendedScreen` shows **without** signing out.
  - **403 with `upgrade_required`** is a plan-gated feature. The app re-syncs `/me` and the UI
    gates on `tenant.features.<name>`.
- Any request that bypasses `apiRequest` (the boleta PDF download, the suspend probe) must add
  `X-Tenant` and both auth headers itself.
- Seller modules live at `src/api/*.ts`, admin modules at `src/api/admin/*.ts`. **Every module
  maps the server's snake_case and string decimals to camelCase and `number`** before returning.
  Types in `src/types/index.ts` are those normalized shapes. Add new endpoints the same way.

### App shell and state

- `App.tsx`: fonts → `ToastProvider` → `PrinterProvider` → `AuthProvider` → `Root`.
  `PrinterProvider` sits outside auth on purpose: the printer belongs to the device and stays
  connected across sign-outs. `Root` picks one of: splash, suspended screen, login, seller tree,
  admin tree, or admin in modo venta. Each tree is wrapped in `ThemeProvider role=...`.
- `src/context/`: `AuthContext` (secure-store token+tenant via `src/auth/tokenStorage.ts`,
  validated against `/me`, plus the plan), `CartContext` (AsyncStorage, clamped to stock),
  `PosBranchContext`, `PosModeContext`, `PrinterContext`, `ToastContext`.
- `src/navigation/`: `AppNavigator` (seller tabs: Dashboard / Catalog / Cart / Orders) and
  `AdminNavigator` (Home / Products / Sales / More). Param lists are in `types.ts`. Navigators
  run with `headerShown: false`.
- `src/services/printer.ts` wraps Bluetooth Classic SPP, which is Android only.
- Numbered pagination: `usePagedList` (hook) + `PagedList` / `Pagination` (components). Each
  page **replaces** the list, and `fetchPage` must be memoised because its identity change is
  what resets to page 1. Use these instead of writing a new paging loop.

### Theming

- **Role-based palette:** seller = amber, admin = navy (`palettes` in `src/theme/colors.ts`).
  Read the primary color through `useTheme()` / `useThemedStyles(c => StyleSheet.create(...))`
  from `src/theme/theme.tsx`, never through a static `StyleSheet`. A static sheet is built at
  module load, before the role is known. The status-bar style follows the chrome
  (`App.tsx`).
- **`src/theme/tokens.ts` is the single source for size, rhythm and shape.** Never write a raw
  number for font size, spacing, radius or control size:
  - Type: `FONT_SIZE` (role-named, e.g. `body`, `caption`, `heading`) and **`FONT_FAMILY`** for
    weight. RN can't combine a custom font with a numeric `fontWeight`, so bold text is
    `fontFamily: FONT_FAMILY.bold`, not `fontWeight: '700'`.
  - Spacing: `SPACING` (`hairline` 2 is the one deliberate off-grid step).
  - Shape: `RADIUS` (`badge` / `control` / `card` / `sheet` / `pill`). Circles and pills use
    `RADIUS.pill`, never `width / 2`.
  - Sizes: `TOUCH_MIN` (44), `CONTROL_HEIGHT`, `SIZE` (`disc`, `iconBox`, `thumb`, ...). Size a
    control to `TOUCH_MIN` instead of adding `HIT_SLOP`. Use `HIT_SLOP` only for a control that
    can't grow, such as an "✕" inside a chip or field. `ROW_PRESS_OPACITY` is the press
    feedback for tappable rows.

### Conventions worth keeping

- **Seller and admin render the same components** (`src/components/`). They are one product
  with two scopes. If both roles need something, it goes in `src/components/`, not in a second
  copy. The common building blocks are `PushedHeader` / `ScreenTitle` (headers),
  `LoadingState` / `EmptyState` (every loading / empty / failed state), `BottomSheet` (every
  picker and inline form), `Select`, `SearchBar`, `FilterControls`, `SaleRow`, `StockBadge`.
  Shared label and color maps live in `src/utils/` (`productStatus`, `payment`,
  `sortOptions`, ...).
- **Safe-area insets:** the tab bar already reserves the bottom inset, so screens inside a
  navigator must **not** add `insets.bottom`. Only `LoginScreen` (and other screens outside the
  navigators) pay it. The top is the opposite: each screen, or its header component, pays
  `insets.top`.
- **Sales are NOT idempotent:** `POST /sales` uses a 30s `timeoutMs`. On timeout the client
  throws `TIMEOUT_STATUS` (408), and checkout handles the "unknown state" case. Never add
  silent retries.
- **Business-rule errors** come back as `422` with an explanatory message (category with
  children, attribute value in use, self-deletion, ...). Show that message rather than writing
  a new one.
- **Stock edits merge:** `PUT .../stock` changes only the branches you send.
- **Attribute values:** rename through `PUT /attributes/{a}/values/{v}` (by id). The attribute
  `PUT` diff-syncs values *by string*, so renaming there deletes and recreates the value, which
  breaks the variations that point at it.
- UI copy is Spanish. Code and comments are English.

## App identity

`app.json`: display name **"No inventes"**, slug `noinventes`, package / bundle id
`com.noinventes.app`, EAS project `@mizonaonline/noinventes` (`extra.eas.projectId`
`bff9e91b-4c75-495d-b7fc-752820e3cdd4`). This is a separate app from the old Stockly (`com.stockly.app`) and Monatekeda
builds, so its APK installs alongside them instead of updating them. Camera, photos,
media-library and Bluetooth (+ fine location, which Android requires for BT scanning)
permissions are declared there.
