import { WarningIcon } from "../ui";
import { Button, RowIcon, SettingsGroup, SettingsRow, SheetHeader } from "../kit";
import type { MailAppHook } from "../../hooks/useMailApp";

// 「すべてのアカウントからログアウト」の確認中を表す logoutConfirm の値（メールアドレスにはならない文字）
export const LOGOUT_ALL_CONFIRM = "*";

// アカウントメニュー: ログインしているアカウントの一覧・アカウントごとのログアウト・別のアカウントでのログイン
export function AccountMenuModal({ app, logoutConfirm, setLogoutConfirm }: { app: MailAppHook; logoutConfirm: string | null; setLogoutConfirm: (account: string | null) => void }) {
  const { safeBack } = app.actions;
  // ログインしているアカウントを、どれも同じ扱いで並べる（最初にログインしたアカウントを特別に見せない）
  const me = app.auth?.session?.user?.email || "";
  const accounts = [me, ...((app.state.linkedAccounts as string[]) || [])].filter(Boolean);
  const profiles = app.state.linkedAccountProfiles as Record<string, { name?: string; picture?: string }>;
  const reauth = (app.state.reauthNeededAccounts as string[]) || [];
  return (
  <div className="px-4 pb-5">
    <SheetHeader title="ログイン中のアカウント" onClose={() => { setLogoutConfirm(null); safeBack(); }} />

    <SettingsGroup className="mb-4">
      {accounts.map((a) => {
        const needsReauth = reauth.includes(a);
        const profile = a === me ? { name: app.auth?.session?.user?.name || undefined, picture: app.auth?.session?.user?.image || undefined } : profiles?.[a];
        return (
          <div key={a} className="px-4 py-3">
            <div className="flex items-center justify-between gap-2 min-h-10">
              <div className="flex items-center gap-3 min-w-0">
                {/* eslint-disable-next-line @next/next/no-img-element -- アカウントの小さなプロフィール画像。next/image の最適化は Worker の中継が増えるので使わない（ほかのアカウント画像と同じ） */}
                <img
                  src={profile?.picture || `/api/avatar?name=${encodeURIComponent(profile?.name || a)}`}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-10 h-10 rounded-full flex-shrink-0"
                />
                <div className="min-w-0">
                  {profile?.name && <div className="text-sm font-bold text-fg truncate">{profile.name}</div>}
                  <div className={`truncate ${profile?.name ? "text-xs text-muted" : "text-sm text-fg-2"}`}>{a}</div>
                </div>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                {logoutConfirm === a ? (
                  <>
                    <Button size="sm" variant="danger" onClick={() => { setLogoutConfirm(null); void app.actions.logoutAccount(a); }}>はい</Button>
                    <Button size="sm" variant="secondary" onClick={() => setLogoutConfirm(null)}>いいえ</Button>
                  </>
                ) : (
                  <>
                    {needsReauth && (
                      <Button size="sm" variant="secondary" className="text-pin"
                        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- API ルートが Google のログイン画面へ転送するので、ページごと移動する必要がある
                        onClick={() => { window.location.href = "/api/accounts/connect"; }}
                        title="ログインが切れています。再ログインしてください"
                      >
                        <WarningIcon className="w-3.5 h-3.5" /> 再ログイン
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" className="text-danger-fg" onClick={() => setLogoutConfirm(a)}>ログアウト</Button>
                  </>
                )}
              </div>
            </div>
            {logoutConfirm === a && (
              <div className="text-xs text-muted mt-1.5">このアカウントだけログアウトします。ほかのアカウントはそのまま使えます。このアカウントの設定は残り、もう一度ログインすれば元どおりに使えます</div>
            )}
            {needsReauth && logoutConfirm !== a && (
              <div className="text-xs text-pin mt-1.5">
                ログインが切れているため、このアカウントのメールが読み込めていません。「再ログイン」からログインし直してください。
              </div>
            )}
          </div>
        );
      })}
    </SettingsGroup>

    <SettingsGroup>
      <SettingsRow icon={<RowIcon name="plus" color="purple" />} title="別のアカウントを追加" chevron={false}
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- API ルートが Google のログイン画面へ転送するので、ページごと移動する必要がある
        onClick={() => { window.location.href = "/api/accounts/connect"; }} />
      {logoutConfirm === LOGOUT_ALL_CONFIRM ? (
        <div className="px-4 py-3">
          <div className="text-xs text-muted mb-2">すべてのアカウントからログアウトします。アカウントの連携もすべて消えるので、使うにはもう一度ログインして連携し直してください。各アカウントの設定は残ります</div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="danger" onClick={() => { setLogoutConfirm(null); void app.actions.logoutAll(); }}>はい</Button>
            <Button size="sm" variant="secondary" onClick={() => setLogoutConfirm(null)}>いいえ</Button>
          </div>
        </div>
      ) : (
        <SettingsRow icon={<RowIcon name="logout" color="red" />} danger chevron={false}
          title={accounts.length > 1 ? "すべてのアカウントからログアウト" : "ログアウト"}
          // 確認で「はい」を押したら、連携もすべて外し、端末の通知・データを消してからログアウトする（useAccounts.ts の logoutAll）
          onClick={() => setLogoutConfirm(LOGOUT_ALL_CONFIRM)} />
      )}
    </SettingsGroup>
  </div>
  );
}
