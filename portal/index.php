<?php
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

silabs_send_security_headers();

$isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
    || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');

session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/portal',
    'httponly' => true,
    'secure' => $isHttps,
    'samesite' => 'Lax',
]);
session_start();

if (empty($_SESSION['csrf_token'])) {
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
}

$configured = silabs_portal_is_configured();
$envManaged = silabs_env_admin_password() !== '';
$error = '';
$notice = '';
$activeTab = isset($_GET['tab']) && in_array($_GET['tab'], ['overview', 'directory', 'notices', 'apks', 'users'], true)
    ? (string) $_GET['tab']
    : 'overview';

$currentUser = !empty($_SESSION['portal_uid']) ? silabs_resolve_session_user((string) $_SESSION['portal_uid']) : null;
if (!empty($_SESSION['portal_uid']) && $currentUser === null) {
    $_SESSION = [];
    session_destroy();
    session_start();
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $csrf = (string) ($_POST['csrf_token'] ?? '');
    if (empty($_POST) && empty($_FILES) && (int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 0) {
        $activeTab = 'apks';
        $error = 'The uploaded file exceeded the server POST size limit. Increase upload_max_filesize and post_max_size in cPanel MultiPHP INI Editor.';
    } elseif (!hash_equals((string) $_SESSION['csrf_token'], $csrf)) {
        $error = 'Your session expired. Please refresh and try again.';
    } else {
        $action = (string) ($_POST['action'] ?? '');

        if ($action === 'setup' && !$configured) {
            $displayName = silabs_clean_text((string) ($_POST['display_name'] ?? 'Workspace Admin'), 80);
            $username = silabs_clean_text((string) ($_POST['username'] ?? ''), 40);
            $password = (string) ($_POST['password'] ?? '');
            $confirm = (string) ($_POST['confirm_password'] ?? '');

            if (!preg_match('/^[a-zA-Z0-9._-]{2,40}$/', $username)) {
                $error = 'Username must be 2–40 characters (letters, numbers, dot, underscore, hyphen).';
            } elseif (strlen($password) < 8 || strlen($password) > 128) {
                $error = 'Choose a password between 8 and 128 characters.';
            } elseif (!hash_equals($password, $confirm)) {
                $error = 'Passwords do not match.';
            } else {
                $newId = 'usr_' . bin2hex(random_bytes(6));
                $saved = silabs_save_users([[
                    'id' => $newId,
                    'username' => $username,
                    'displayName' => $displayName !== '' ? $displayName : $username,
                    'role' => 'admin',
                    'active' => true,
                    'passwordHash' => password_hash($password, PASSWORD_DEFAULT),
                    'createdAt' => gmdate('c'),
                ]]);
                if ($saved) {
                    session_regenerate_id(true);
                    $_SESSION['portal_uid'] = $newId;
                    $currentUser = silabs_resolve_session_user($newId);
                    $configured = true;
                } else {
                    $error = 'Could not save workspace admin credentials on server.';
                }
            }
        } elseif ($action === 'login' && $configured) {
            $attempts = (int) ($_SESSION['login_attempts'] ?? 0);
            $windowStart = (int) ($_SESSION['login_window_start'] ?? time());
            if (time() - $windowStart > 900) {
                $attempts = 0;
                $windowStart = time();
            }

            if ($attempts >= 10) {
                $error = 'Too many sign-in attempts. Please wait a few minutes.';
            } else {
                $username = (string) ($_POST['username'] ?? '');
                $password = (string) ($_POST['password'] ?? '');
                $authUser = silabs_authenticate_user($username, $password);
                if ($authUser !== null) {
                    session_regenerate_id(true);
                    $_SESSION['portal_uid'] = $authUser['id'];
                    $_SESSION['login_attempts'] = 0;
                    $currentUser = $authUser;
                } else {
                    $_SESSION['login_attempts'] = $attempts + 1;
                    $_SESSION['login_window_start'] = $windowStart;
                    $error = 'Invalid credentials or disabled account.';
                }
            }
        } elseif ($action === 'logout') {
            $_SESSION = [];
            session_destroy();
            header('Location: /portal/index.php');
            exit;
        } elseif ($currentUser !== null) {
            $isAdmin = $currentUser['role'] === 'admin';
            $canEdit = $isAdmin || $currentUser['role'] === 'editor';

            if ($action === 'reset_analytics') {
                if (!$isAdmin) {
                    $error = 'Only administrators can reset analytics counters.';
                } else {
                    silabs_write_json(SILABS_ANALYTICS_FILE, silabs_default_analytics());
                    $notice = 'Analytics counters have been reset.';
                }
            } elseif ($action === 'notice_add') {
                $activeTab = 'notices';
                if (!$canEdit) {
                    $error = 'Viewer accounts cannot post notices.';
                } else {
                    $title = silabs_clean_text((string) ($_POST['title'] ?? ''), 100);
                    $body = silabs_clean_multiline((string) ($_POST['body'] ?? ''), 600);
                    $category = silabs_clean_text((string) ($_POST['category'] ?? 'General'), 30);
                    if (strlen($title) < 3 || strlen($body) < 5) {
                        $error = 'Provide a notice title and message.';
                    } else {
                        $notices = silabs_read_notices();
                        array_unshift($notices, [
                            'id' => 'ntc_' . bin2hex(random_bytes(5)),
                            'title' => $title,
                            'body' => $body,
                            'category' => $category !== '' ? $category : 'General',
                            'author' => $currentUser['displayName'],
                            'createdAt' => gmdate('c'),
                        ]);
                        silabs_save_notices($notices);
                        $notice = 'Workspace notice published.';
                    }
                }
            } elseif ($action === 'notice_delete') {
                $activeTab = 'notices';
                if (!$canEdit) {
                    $error = 'Viewer accounts cannot remove notices.';
                } else {
                    $noticeId = silabs_clean_text((string) ($_POST['notice_id'] ?? ''), 40);
                    $notices = array_filter(silabs_read_notices(), static fn ($n) => ($n['id'] ?? '') !== $noticeId);
                    silabs_save_notices($notices);
                    $notice = 'Workspace notice removed.';
                }
            } elseif ($action === 'apk_upload') {
                $activeTab = 'apks';
                if (!$isAdmin) {
                    $error = 'Administrator permission is required to upload Android APKs.';
                } else {
                    $appId = strtolower(trim((string) ($_POST['app_id'] ?? '')));
                    $rawVersion = silabs_clean_text((string) ($_POST['version'] ?? '1.0.0'), 32);
                    $version = preg_match('/^[A-Za-z0-9._+-]{1,32}$/', $rawVersion) ? $rawVersion : '1.0.0';
                    $notes = silabs_clean_multiline((string) ($_POST['notes'] ?? ''), 300);
                    $file = $_FILES['apk_file'] ?? null;

                    if (!isset(SILABS_ALLOWED_APPS[$appId])) {
                        $error = 'Select either OvaAI or Minimids.';
                    } elseif (!is_array($file) || !isset($file['error'])) {
                        $error = 'Choose an Android .apk file to upload.';
                    } elseif ((int) $file['error'] === UPLOAD_ERR_INI_SIZE || (int) $file['error'] === UPLOAD_ERR_FORM_SIZE) {
                        $error = 'APK file exceeds the PHP server upload limit. Increase upload_max_filesize and post_max_size in cPanel MultiPHP INI Editor.';
                    } elseif ((int) $file['error'] !== UPLOAD_ERR_OK) {
                        $error = 'APK upload failed (error code ' . (int) $file['error'] . ').';
                    } else {
                        $origName = (string) ($file['name'] ?? '');
                        $tmpName = (string) ($file['tmp_name'] ?? '');
                        $size = (int) ($file['size'] ?? 0);
                        $ext = strtolower(pathinfo($origName, PATHINFO_EXTENSION));

                        if ($ext !== 'apk') {
                            $error = 'Only .apk Android installer packages are permitted.';
                        } elseif ($size < 4 || $size > SILABS_MAX_APK_BYTES) {
                            $error = 'APK size must be under 100 MB.';
                        } elseif (!is_uploaded_file($tmpName) || !silabs_valid_apk_file($tmpName)) {
                            $error = 'Invalid APK archive signature. Ensure this is a valid Android APK package.';
                        } else {
                            silabs_ensure_uploads_dir();
                            $destPath = silabs_resolve_apk_path($appId);
                            if ($destPath !== null && move_uploaded_file($tmpName, $destPath)) {
                                @chmod($destPath, 0640);
                                $apks = silabs_read_apks();
                                $apks[$appId] = [
                                    'id' => $appId,
                                    'name' => SILABS_ALLOWED_APPS[$appId],
                                    'version' => $version,
                                    'notes' => $notes,
                                    'sizeBytes' => (int) filesize($destPath),
                                    'originalName' => silabs_clean_text($origName, 100),
                                    'uploadedBy' => $currentUser['displayName'] ?: $currentUser['username'],
                                    'updatedAt' => gmdate('c'),
                                ];
                                silabs_save_apks($apks);
                                $notice = SILABS_ALLOWED_APPS[$appId] . ' APK v' . $version . ' published to the website.';
                            } else {
                                $error = 'Could not save uploaded APK file on the server.';
                            }
                        }
                    }
                }
            } elseif ($action === 'apk_delete') {
                $activeTab = 'apks';
                if (!$isAdmin) {
                    $error = 'Administrator permission is required to remove APK releases.';
                } else {
                    $appId = strtolower(trim((string) ($_POST['app_id'] ?? '')));
                    $apkPath = silabs_resolve_apk_path($appId);
                    if ($apkPath === null) {
                        $error = 'Invalid application identifier.';
                    } else {
                        if (is_file($apkPath)) {
                            @unlink($apkPath);
                        }
                        $apks = silabs_read_apks();
                        $apks[$appId] = null;
                        silabs_save_apks($apks);
                        $notice = SILABS_ALLOWED_APPS[$appId] . ' APK removed.';
                    }
                }
            } elseif (in_array($action, ['user_create', 'user_update', 'user_reset_pw', 'user_delete'], true)) {
                $activeTab = 'users';
                if (!$isAdmin) {
                    $error = 'Administrator permission is required for user management.';
                } else {
                    $users = silabs_read_users();
                    if ($action === 'user_create') {
                        $displayName = silabs_clean_text((string) ($_POST['display_name'] ?? ''), 80);
                        $username = silabs_clean_text((string) ($_POST['username'] ?? ''), 40);
                        $role = (string) ($_POST['role'] ?? 'viewer');
                        $password = (string) ($_POST['password'] ?? '');

                        $exists = false;
                        foreach ($users as $u) {
                            if (strcasecmp((string) ($u['username'] ?? ''), $username) === 0) {
                                $exists = true;
                                break;
                            }
                        }
                        if ($envManaged && strcasecmp(silabs_env_admin_user(), $username) === 0) {
                            $exists = true;
                        }

                        if (!preg_match('/^[a-zA-Z0-9._-]{2,40}$/', $username)) {
                            $error = 'Username must be 2–40 characters (letters, numbers, ., _, -).';
                        } elseif (strlen($displayName) < 2) {
                            $error = 'Display name must be at least 2 characters.';
                        } elseif (!in_array($role, SILABS_ALLOWED_ROLES, true)) {
                            $error = 'Invalid role selected.';
                        } elseif (strlen($password) < 8 || strlen($password) > 128) {
                            $error = 'Password must be 8–128 characters.';
                        } elseif ($exists) {
                            $error = 'A user with that username already exists.';
                        } else {
                            $users[] = [
                                'id' => 'usr_' . bin2hex(random_bytes(6)),
                                'username' => $username,
                                'displayName' => $displayName,
                                'role' => $role,
                                'active' => true,
                                'passwordHash' => password_hash($password, PASSWORD_DEFAULT),
                                'createdAt' => gmdate('c'),
                            ];
                            silabs_save_users($users);
                            $notice = "User {$username} added.";
                        }
                    } elseif ($action === 'user_update') {
                        $targetId = (string) ($_POST['user_id'] ?? '');
                        $newRole = (string) ($_POST['role'] ?? '');
                        $newActive = ((string) ($_POST['active'] ?? '1')) === '1';
                        $activeAdmins = count(array_filter($users, static fn ($u) => ($u['role'] ?? '') === 'admin' && !empty($u['active'])));

                        foreach ($users as $idx => $u) {
                            if (($u['id'] ?? '') !== $targetId) {
                                continue;
                            }
                            if ($targetId === $currentUser['id'] && (!$newActive || $newRole !== 'admin')) {
                                $error = 'You cannot disable or demote your own active admin account.';
                                break;
                            }
                            $wasActiveAdmin = ($u['role'] ?? '') === 'admin' && !empty($u['active']);
                            if ($wasActiveAdmin && (!$newActive || $newRole !== 'admin') && $activeAdmins <= 1 && !$envManaged) {
                                $error = 'At least one active administrator account is required.';
                                break;
                            }
                            if (in_array($newRole, SILABS_ALLOWED_ROLES, true)) {
                                $users[$idx]['role'] = $newRole;
                            }
                            $users[$idx]['active'] = $newActive;
                            silabs_save_users($users);
                            $notice = 'User access updated.';
                            break;
                        }
                    } elseif ($action === 'user_reset_pw') {
                        $targetId = (string) ($_POST['user_id'] ?? '');
                        $newPw = (string) ($_POST['new_password'] ?? '');
                        if (strlen($newPw) < 8 || strlen($newPw) > 128) {
                            $error = 'New password must be 8–128 characters.';
                        } else {
                            foreach ($users as $idx => $u) {
                                if (($u['id'] ?? '') === $targetId) {
                                    $users[$idx]['passwordHash'] = password_hash($newPw, PASSWORD_DEFAULT);
                                    silabs_save_users($users);
                                    $notice = 'Password updated for ' . (string) $u['username'] . '.';
                                    break;
                                }
                            }
                        }
                    } elseif ($action === 'user_delete') {
                        $targetId = (string) ($_POST['user_id'] ?? '');
                        $activeAdmins = count(array_filter($users, static fn ($u) => ($u['role'] ?? '') === 'admin' && !empty($u['active'])));
                        $targetUser = null;
                        foreach ($users as $u) {
                            if (($u['id'] ?? '') === $targetId) {
                                $targetUser = $u;
                                break;
                            }
                        }
                        if ($targetId === $currentUser['id']) {
                            $error = 'You cannot delete your own account while signed in.';
                        } elseif ($targetUser !== null && ($targetUser['role'] ?? '') === 'admin' && !empty($targetUser['active']) && $activeAdmins <= 1 && !$envManaged) {
                            $error = 'Cannot delete the last active administrator.';
                        } else {
                            $users = array_filter($users, static fn ($u) => ($u['id'] ?? '') !== $targetId);
                            silabs_save_users($users);
                            $notice = 'User account deleted.';
                        }
                    }
                }
            }
        }
    }
}

if ($currentUser !== null && $activeTab === 'users' && $currentUser['role'] !== 'admin') {
    $activeTab = 'overview';
}

$analytics = $currentUser !== null ? silabs_read_json(SILABS_ANALYTICS_FILE, silabs_default_analytics()) : null;
$usersList = ($currentUser !== null && $currentUser['role'] === 'admin') ? silabs_read_users() : [];
$noticesList = $currentUser !== null ? silabs_read_notices() : [];
$apksList = $currentUser !== null ? silabs_read_apks() : [];
$boardDirectory = silabs_board_directory();

function silabs_format_bytes(int $bytes): string
{
    if ($bytes >= 1048576) {
        return number_format($bytes / 1048576, 2) . ' MB';
    }
    if ($bytes >= 1024) {
        return number_format($bytes / 1024, 1) . ' KB';
    }
    return $bytes . ' B';
}

function silabs_esc(string $value): string
{
    return htmlspecialchars($value, ENT_QUOTES, 'UTF-8');
}

function silabs_top_list(array $map, int $limit = 8): array
{
    arsort($map);
    return array_slice($map, 0, $limit, true);
}

$days14 = [];
$maxDay = 1;
if ($analytics !== null) {
    for ($i = 13; $i >= 0; $i--) {
        $date = gmdate('Y-m-d', strtotime("-{$i} days"));
        $bucket = $analytics['daily'][$date] ?? ['page_view' => 0, 'director_share' => 0, 'enquiries' => 0, 'product_click' => 0];
        $views = (int) ($bucket['page_view'] ?? 0);
        if ($views > $maxDay) {
            $maxDay = $views;
        }
        $days14[$date] = [
            'views' => $views,
            'shares' => (int) ($bucket['director_share'] ?? 0),
            'enquiries' => (int) ($bucket['enquiries'] ?? 0),
            'products' => (int) ($bucket['product_click'] ?? 0),
        ];
    }
}
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <meta name="theme-color" content="#00006A">
  <link rel="icon" type="image/webp" href="/assets/silabs-official.webp">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Manrope:wght@500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/portal/portal.css?v=20261207-3">
  <title>Silabs Workspace | Silabs And Co Technologies Ltd</title>
</head>
<body>
  <header class="portal-header">
    <div class="portal-container portal-header-inner">
      <a class="portal-brand" href="/">
        <img src="/assets/silabs-official.webp" alt="Silabs And Co Technologies Ltd" width="38" height="38">
        <span><strong>Silabs Workspace</strong><small>silabs.com.ng · Operations, Analytics &amp; Team Access</small></span>
      </a>
      <div class="portal-header-actions">
        <?php if ($currentUser !== null): ?>
          <span class="user-badge"><?= silabs_esc($currentUser['displayName']) ?> · <?= silabs_esc(strtoupper($currentUser['role'])) ?></span>
        <?php endif; ?>
        <a class="portal-btn portal-btn-ghost" href="/">← Public site</a>
        <?php if ($currentUser !== null): ?>
          <form method="post" class="inline-form">
            <input type="hidden" name="csrf_token" value="<?= silabs_esc((string) $_SESSION['csrf_token']) ?>">
            <input type="hidden" name="action" value="logout">
            <button class="portal-btn portal-btn-light" type="submit">Sign out</button>
          </form>
        <?php endif; ?>
      </div>
    </div>
  </header>

  <main class="portal-container portal-main">
    <?php if ($currentUser === null): ?>
      <section class="portal-auth-wrap">
        <div class="portal-auth-card">
          <span class="portal-kicker"><?= $configured ? 'SILABS WORKSPACE' : 'FIRST-TIME SETUP' ?></span>
          <h1><?= $configured ? 'Sign in to Silabs Workspace' : 'Create Workspace Admin' ?></h1>
          <p class="portal-sub">
            <?= $configured
                ? 'Authorized team access for website analytics, director card sharing links, internal notices, and user administration.'
                : 'No administrator account exists yet. Create your primary admin login to unlock Silabs Workspace.' ?>
          </p>

          <?php if ($error !== ''): ?>
            <div class="portal-alert portal-alert-error" role="alert"><?= silabs_esc($error) ?></div>
          <?php endif; ?>

          <form method="post" class="portal-form">
            <input type="hidden" name="csrf_token" value="<?= silabs_esc((string) $_SESSION['csrf_token']) ?>">
            <input type="hidden" name="action" value="<?= $configured ? 'login' : 'setup' ?>">

            <?php if (!$configured): ?>
              <label>
                <span>Full name</span>
                <input type="text" name="display_name" required maxlength="80" placeholder="Mr. Simeon Serverun">
              </label>
            <?php endif; ?>

            <label>
              <span>Username</span>
              <input type="text" name="username" required autocomplete="username" placeholder="admin" value="<?= silabs_esc($envManaged ? silabs_env_admin_user() : '') ?>">
            </label>

            <label>
              <span>Password</span>
              <input type="password" name="password" required minlength="<?= $configured ? '1' : '8' ?>" autocomplete="<?= $configured ? 'current-password' : 'new-password' ?>" placeholder="<?= $configured ? 'Enter password' : 'Minimum 8 characters' ?>">
            </label>

            <?php if (!$configured): ?>
              <label>
                <span>Confirm password</span>
                <input type="password" name="confirm_password" required minlength="8" autocomplete="new-password" placeholder="Re-enter password">
              </label>
            <?php endif; ?>

            <button class="portal-btn portal-btn-primary portal-btn-full" type="submit">
              <?= $configured ? 'Enter Silabs Workspace →' : 'Create Admin & Enter Workspace →' ?>
            </button>
          </form>
        </div>
      </section>
    <?php else: ?>
      <nav class="workspace-tabs" aria-label="Workspace sections">
        <a class="workspace-tab <?= $activeTab === 'overview' ? 'is-active' : '' ?>" href="/portal/index.php?tab=overview">Overview &amp; Analytics</a>
        <a class="workspace-tab <?= $activeTab === 'directory' ? 'is-active' : '' ?>" href="/portal/index.php?tab=directory">Board &amp; Share Links</a>
        <a class="workspace-tab <?= $activeTab === 'notices' ? 'is-active' : '' ?>" href="/portal/index.php?tab=notices">Team Notices</a>
        <a class="workspace-tab <?= $activeTab === 'apks' ? 'is-active' : '' ?>" href="/portal/index.php?tab=apks">Mobile APKs</a>
        <?php if ($currentUser['role'] === 'admin'): ?>
          <a class="workspace-tab <?= $activeTab === 'users' ? 'is-active' : '' ?>" href="/portal/index.php?tab=users">User Management</a>
        <?php endif; ?>
      </nav>

      <?php if ($error !== ''): ?>
        <div class="portal-alert portal-alert-error" role="alert"><?= silabs_esc($error) ?></div>
      <?php endif; ?>
      <?php if ($notice !== ''): ?>
        <div class="portal-alert portal-alert-ok" role="status"><?= silabs_esc($notice) ?></div>
      <?php endif; ?>

      <?php if ($activeTab === 'overview'): ?>
        <?php
          $totals = $analytics['totals'] ?? [];
          $pageViews = (int) ($totals['page_view'] ?? 0);
          $directorShares = (int) ($totals['director_share'] ?? 0);
          $enquiriesTotal = (int) ($totals['enquiry_whatsapp'] ?? 0) + (int) ($totals['enquiry_email'] ?? 0);
          $productClicks = (int) ($totals['product_click'] ?? 0);
          $views7 = array_sum(array_map(static fn ($d) => $d['views'], array_slice($days14, -7)));
        ?>
        <div class="portal-dash-top">
          <div>
            <span class="portal-kicker">SILABS WORKSPACE · OVERVIEW</span>
            <h1>Website &amp; Leadership Performance</h1>
          </div>
          <div class="portal-dash-controls">
            <a class="portal-btn portal-btn-light" href="/portal/index.php?tab=overview">Refresh</a>
            <?php if ($currentUser['role'] === 'admin'): ?>
              <form method="post" class="inline-form">
                <input type="hidden" name="csrf_token" value="<?= silabs_esc((string) $_SESSION['csrf_token']) ?>">
                <input type="hidden" name="action" value="reset_analytics">
                <button class="portal-btn portal-btn-danger" type="submit">Reset counters</button>
              </form>
            <?php endif; ?>
          </div>
        </div>

        <section class="portal-kpis" aria-label="Key metrics">
          <article class="kpi-card"><span>Total Page Views</span><strong><?= $pageViews ?></strong><small><?= $views7 ?> in the last 7 days</small></article>
          <article class="kpi-card"><span>Director Card Shares</span><strong><?= $directorShares ?></strong><small>Organogram &amp; mandate links</small></article>
          <article class="kpi-card"><span>Enquiry Submissions</span><strong><?= $enquiriesTotal ?></strong><small><?= (int) ($totals['enquiry_whatsapp'] ?? 0) ?> WhatsApp · <?= (int) ($totals['enquiry_email'] ?? 0) ?> Email</small></article>
          <article class="kpi-card"><span>Product &amp; Partner Clicks</span><strong><?= $productClicks ?></strong><small>Outbound ecosystem visits</small></article>
        </section>

        <section class="portal-panel">
          <div class="panel-head">
            <h2>14-Day Page View Trend</h2>
            <span>Updated <?= silabs_esc((string) ($analytics['updatedAt'] ?? '')) ?></span>
          </div>
          <div class="chart-bars">
            <?php foreach ($days14 as $day => $counts): ?>
              <?php $pct = $maxDay > 0 ? max(4, (int) round(($counts['views'] / $maxDay) * 100)) : 4; ?>
              <div class="chart-col" title="<?= silabs_esc($day) ?>: <?= $counts['views'] ?> views">
                <div class="chart-track"><div class="chart-fill" style="height: <?= $counts['views'] > 0 ? $pct : 3 ?>%"></div></div>
                <b><?= $counts['views'] ?></b>
                <small><?= silabs_esc(substr($day, 5)) ?></small>
              </div>
            <?php endforeach; ?>
          </div>
        </section>

        <section class="portal-grid-2">
          <article class="portal-panel">
            <div class="panel-head"><h2>Most Shared Director Cards</h2><span>silabs.com.ng/#director-*</span></div>
            <?php $topDirectors = silabs_top_list($analytics['directors'] ?? []); ?>
            <?php if (empty($topDirectors)): ?>
              <p class="portal-empty">No director card share events recorded yet.</p>
            <?php else: ?>
              <ul class="metric-list">
                <?php foreach ($topDirectors as $name => $count): ?>
                  <li><span><?= silabs_esc((string) $name) ?></span><strong><?= (int) $count ?></strong></li>
                <?php endforeach; ?>
              </ul>
            <?php endif; ?>
          </article>

          <article class="portal-panel">
            <div class="panel-head"><h2>Product &amp; Ecosystem Clicks</h2><span>Outbound interest</span></div>
            <?php $topProducts = silabs_top_list($analytics['products'] ?? []); ?>
            <?php if (empty($topProducts)): ?>
              <p class="portal-empty">No product or partner clicks recorded yet.</p>
            <?php else: ?>
              <ul class="metric-list">
                <?php foreach ($topProducts as $name => $count): ?>
                  <li><span><?= silabs_esc((string) $name) ?></span><strong><?= (int) $count ?></strong></li>
                <?php endforeach; ?>
              </ul>
            <?php endif; ?>
          </article>

          <article class="portal-panel">
            <div class="panel-head"><h2>Enquiries by Service</h2><span>WhatsApp &amp; email drafts</span></div>
            <?php $topServices = silabs_top_list($analytics['services'] ?? []); ?>
            <?php if (empty($topServices)): ?>
              <p class="portal-empty">No enquiry drafts recorded yet.</p>
            <?php else: ?>
              <ul class="metric-list">
                <?php foreach ($topServices as $name => $count): ?>
                  <li><span><?= silabs_esc((string) $name) ?></span><strong><?= (int) $count ?></strong></li>
                <?php endforeach; ?>
              </ul>
            <?php endif; ?>
          </article>

          <article class="portal-panel">
            <div class="panel-head"><h2>Traffic Sources &amp; Devices</h2><span>First-party breakdown</span></div>
            <?php $topRefs = silabs_top_list($analytics['referrers'] ?? [], 5); ?>
            <?php $devices = silabs_top_list($analytics['devices'] ?? [], 5); ?>
            <?php if (empty($topRefs) && empty($devices)): ?>
              <p class="portal-empty">No visit source data recorded yet.</p>
            <?php else: ?>
              <ul class="metric-list">
                <?php foreach ($topRefs as $ref => $count): ?>
                  <li><span>Source: <?= silabs_esc((string) $ref) ?></span><strong><?= (int) $count ?></strong></li>
                <?php endforeach; ?>
                <?php foreach ($devices as $dev => $count): ?>
                  <li><span>Device: <?= silabs_esc((string) $dev) ?></span><strong><?= (int) $count ?></strong></li>
                <?php endforeach; ?>
              </ul>
            <?php endif; ?>
          </article>
        </section>

        <section class="portal-panel">
          <div class="panel-head"><h2>Recent Activity</h2><span>Latest 15 events</span></div>
          <?php $recent = array_slice($analytics['recent'] ?? [], 0, 15); ?>
          <?php if (empty($recent)): ?>
            <p class="portal-empty">Activity will appear here as visitors browse silabs.com.ng, share director cards, or start enquiries.</p>
          <?php else: ?>
            <div class="table-wrap">
              <table class="portal-table">
                <thead><tr><th>Event</th><th>Target / Label</th><th>Device</th><th>Source</th><th>Time (UTC)</th></tr></thead>
                <tbody>
                  <?php foreach ($recent as $row): ?>
                    <tr>
                      <td><span class="event-pill"><?= silabs_esc((string) ($row['type'] ?? '')) ?></span></td>
                      <td><?= silabs_esc((string) ($row['label'] ?? '')) ?></td>
                      <td><?= silabs_esc((string) ($row['device'] ?? '')) ?></td>
                      <td><?= silabs_esc((string) ($row['referrer'] ?? '')) ?></td>
                      <td><?= silabs_esc(substr((string) ($row['timestamp'] ?? ''), 0, 19)) ?></td>
                    </tr>
                  <?php endforeach; ?>
                </tbody>
              </table>
            </div>
          <?php endif; ?>
        </section>

      <?php elseif ($activeTab === 'directory'): ?>
        <div class="portal-dash-top">
          <div>
            <span class="portal-kicker">EXECUTIVE GOVERNANCE</span>
            <h1>Board Directory &amp; Shareable Cards</h1>
          </div>
        </div>
        <section class="portal-panel">
          <div class="panel-head">
            <h2>Direct Director Profile URLs</h2>
            <span>Canonical domain: https://silabs.com.ng</span>
          </div>
          <div class="directory-grid">
            <?php foreach ($boardDirectory as $dir): ?>
              <?php $cardUrl = 'https://silabs.com.ng/#' . $dir['slug']; ?>
              <article class="dir-item">
                <div class="dir-item-top">
                  <span class="event-pill"><?= silabs_esc($dir['tier']) ?></span>
                </div>
                <h3><?= silabs_esc($dir['name']) ?></h3>
                <p><?= silabs_esc($dir['role']) ?></p>
                <div class="dir-url"><?= silabs_esc($cardUrl) ?></div>
                <div class="dir-actions">
                  <a class="portal-btn portal-btn-light portal-btn-sm" href="/#<?= silabs_esc($dir['slug']) ?>">Open card ↗</a>
                </div>
              </article>
            <?php endforeach; ?>
          </div>
        </section>

      <?php elseif ($activeTab === 'notices'): ?>
        <div class="portal-dash-top">
          <div>
            <span class="portal-kicker">INTERNAL COMMUNICATIONS</span>
            <h1>Team Notices &amp; Updates</h1>
          </div>
        </div>

        <?php if ($currentUser['role'] === 'admin' || $currentUser['role'] === 'editor'): ?>
          <section class="portal-panel">
            <div class="panel-head"><h2>Post Workspace Notice</h2><span>Visible to all signed-in team members</span></div>
            <form method="post" class="portal-form">
              <input type="hidden" name="csrf_token" value="<?= silabs_esc((string) $_SESSION['csrf_token']) ?>">
              <input type="hidden" name="action" value="notice_add">
              <div class="portal-form-grid">
                <label>
                  <span>Title</span>
                  <input type="text" name="title" required maxlength="100" placeholder="e.g. Monthly Board Sync">
                </label>
                <label>
                  <span>Category</span>
                  <select name="category">
                    <option value="Governance">Governance</option>
                    <option value="Operations">Operations</option>
                    <option value="Engineering">Engineering</option>
                    <option value="Finance">Finance</option>
                    <option value="General">General</option>
                  </select>
                </label>
              </div>
              <label>
                <span>Message</span>
                <textarea name="body" rows="3" required maxlength="600" placeholder="Share an operational update, deadline, or directive..."></textarea>
              </label>
              <div>
                <button class="portal-btn portal-btn-primary" type="submit">Publish notice</button>
              </div>
            </form>
          </section>
        <?php endif; ?>

        <section class="portal-panel">
          <div class="panel-head"><h2>Active Notices</h2><span><?= count($noticesList) ?> entries</span></div>
          <div class="notices-list">
            <?php foreach ($noticesList as $item): ?>
              <article class="notice-card">
                <div class="notice-head">
                  <div>
                    <span class="event-pill"><?= silabs_esc((string) ($item['category'] ?? 'General')) ?></span>
                    <h3><?= silabs_esc((string) ($item['title'] ?? '')) ?></h3>
                  </div>
                  <?php if ($currentUser['role'] === 'admin' || $currentUser['role'] === 'editor'): ?>
                    <form method="post" class="inline-form">
                      <input type="hidden" name="csrf_token" value="<?= silabs_esc((string) $_SESSION['csrf_token']) ?>">
                      <input type="hidden" name="action" value="notice_delete">
                      <input type="hidden" name="notice_id" value="<?= silabs_esc((string) ($item['id'] ?? '')) ?>">
                      <button class="portal-btn portal-btn-danger portal-btn-sm" type="submit">Remove</button>
                    </form>
                  <?php endif; ?>
                </div>
                <p><?= silabs_esc((string) ($item['body'] ?? '')) ?></p>
                <div class="notice-meta">Posted by <?= silabs_esc((string) ($item['author'] ?? 'Team')) ?> · <?= silabs_esc(substr((string) ($item['createdAt'] ?? ''), 0, 10)) ?></div>
              </article>
            <?php endforeach; ?>
          </div>
        </section>

      <?php elseif ($activeTab === 'apks'): ?>
        <div class="portal-dash-top">
          <div>
            <span class="portal-kicker">ANDROID DISTRIBUTION</span>
            <h1>Mobile App APK Releases</h1>
          </div>
        </div>

        <section class="portal-panel">
          <div class="panel-head"><h2>Published Android Apps</h2><span>Synced with #products on silabs.com.ng</span></div>
          <div class="apks-grid">
            <?php foreach (SILABS_ALLOWED_APPS as $appId => $appName): ?>
              <?php $apk = $apksList[$appId] ?? null; ?>
              <article class="apk-card">
                <div class="apk-card-head">
                  <div>
                    <span class="event-pill">ANDROID APK</span>
                    <h3><?= silabs_esc($appName) ?></h3>
                  </div>
                  <span class="status-pill-ws <?= $apk !== null ? 'status-active' : 'status-disabled' ?>">
                    <?= $apk !== null ? 'Ready for download' : 'Not uploaded' ?>
                  </span>
                </div>
                <?php if ($apk !== null): ?>
                  <p class="apk-meta">
                    Version <strong><?= silabs_esc((string) $apk['version']) ?></strong> ·
                    <?= silabs_esc(silabs_format_bytes((int) $apk['sizeBytes'])) ?> ·
                    Uploaded <?= silabs_esc(substr((string) $apk['updatedAt'], 0, 10)) ?> by <?= silabs_esc((string) $apk['uploadedBy']) ?>
                  </p>
                  <?php if ((string) $apk['notes'] !== ''): ?>
                    <p class="apk-notes"><?= silabs_esc((string) $apk['notes']) ?></p>
                  <?php endif; ?>
                  <div class="dir-actions">
                    <a class="portal-btn portal-btn-light portal-btn-sm" href="/portal/download.php?app=<?= silabs_esc($appId) ?>">Download APK ↓</a>
                    <?php if ($currentUser['role'] === 'admin'): ?>
                      <form method="post" class="inline-form">
                        <input type="hidden" name="csrf_token" value="<?= silabs_esc((string) $_SESSION['csrf_token']) ?>">
                        <input type="hidden" name="action" value="apk_delete">
                        <input type="hidden" name="app_id" value="<?= silabs_esc($appId) ?>">
                        <button class="portal-btn portal-btn-danger portal-btn-sm" type="submit">Remove APK</button>
                      </form>
                    <?php endif; ?>
                  </div>
                <?php else: ?>
                  <p class="apk-meta">No APK uploaded yet. The public product card shows an early-access status until an administrator uploads the installer.</p>
                <?php endif; ?>
              </article>
            <?php endforeach; ?>
          </div>
        </section>

        <?php if ($currentUser['role'] === 'admin'): ?>
          <section class="portal-panel">
            <div class="panel-head"><h2>Upload or Replace APK</h2><span>Admin-only · .apk up to 100 MB</span></div>
            <form method="post" enctype="multipart/form-data" class="portal-form">
              <input type="hidden" name="csrf_token" value="<?= silabs_esc((string) $_SESSION['csrf_token']) ?>">
              <input type="hidden" name="action" value="apk_upload">
              <div class="portal-form-grid">
                <label>
                  <span>Target product</span>
                  <select name="app_id" required>
                    <option value="ovaai">OvaAI</option>
                    <option value="minimids">Minimids</option>
                  </select>
                </label>
                <label>
                  <span>Version label</span>
                  <input type="text" name="version" required maxlength="32" value="1.0.0" placeholder="e.g. 1.0.0">
                </label>
              </div>
              <label>
                <span>Android APK file (.apk)</span>
                <input type="file" name="apk_file" accept=".apk,application/vnd.android.package-archive" required>
              </label>
              <label>
                <span>Release notes (optional)</span>
                <textarea name="notes" rows="2" maxlength="300" placeholder="Summary of build features or minimum Android version..."></textarea>
              </label>
              <div>
                <button class="portal-btn portal-btn-primary" type="submit">Upload &amp; publish APK</button>
              </div>
              <p class="notice-meta">On HosterCity shared hosting, set <strong>upload_max_filesize</strong> and <strong>post_max_size</strong> to 128M in cPanel → MultiPHP INI Editor for large APKs.</p>
            </form>
          </section>
        <?php endif; ?>

      <?php elseif ($activeTab === 'users' && $currentUser['role'] === 'admin'): ?>
        <?php
          $totalUsers = count($usersList);
          $activeUsers = count(array_filter($usersList, static fn ($u) => !empty($u['active'])));
          $adminUsers = count(array_filter($usersList, static fn ($u) => ($u['role'] ?? '') === 'admin' && !empty($u['active'])));
        ?>
        <div class="portal-dash-top">
          <div>
            <span class="portal-kicker">ADMINISTRATION</span>
            <h1>User Management</h1>
          </div>
        </div>

        <section class="portal-kpis">
          <article class="kpi-card"><span>Workspace Accounts</span><strong><?= $totalUsers ?></strong><small><?= $envManaged ? 'Plus env super-admin' : 'Stored server-side' ?></small></article>
          <article class="kpi-card"><span>Active Members</span><strong><?= $activeUsers ?></strong><small>Permitted to sign in</small></article>
          <article class="kpi-card"><span>Administrators</span><strong><?= $adminUsers ?></strong><small>Full user &amp; system control</small></article>
          <article class="kpi-card"><span>Roles Supported</span><strong>3</strong><small>Admin · Editor · Viewer</small></article>
        </section>

        <section class="portal-panel">
          <div class="panel-head"><h2>Add Team Member</h2><span>Passwords hashed automatically on the server</span></div>
          <form method="post" class="portal-form">
            <input type="hidden" name="csrf_token" value="<?= silabs_esc((string) $_SESSION['csrf_token']) ?>">
            <input type="hidden" name="action" value="user_create">
            <div class="portal-form-grid">
              <label>
                <span>Full name</span>
                <input type="text" name="display_name" required maxlength="80" placeholder="e.g. Mr. Ishaq Muhammad Idris">
              </label>
              <label>
                <span>Username</span>
                <input type="text" name="username" required maxlength="40" pattern="[A-Za-z0-9._-]{2,40}" placeholder="e.g. ishaq.idris">
              </label>
              <label>
                <span>Role</span>
                <select name="role">
                  <option value="viewer">Viewer (Read-only analytics &amp; notices)</option>
                  <option value="editor">Editor (Analytics + post/remove notices)</option>
                  <option value="admin">Admin (Full workspace &amp; user management)</option>
                </select>
              </label>
              <label>
                <span>Temporary password</span>
                <input type="password" name="password" required minlength="8" maxlength="128" placeholder="Minimum 8 characters">
              </label>
            </div>
            <div>
              <button class="portal-btn portal-btn-primary" type="submit">Create workspace user</button>
            </div>
          </form>
        </section>

        <section class="portal-panel">
          <div class="panel-head"><h2>Team Accounts</h2><span>Manage roles, status, and password resets</span></div>
          <?php if (empty($usersList)): ?>
            <p class="portal-empty">No accounts created yet in users storage.</p>
          <?php else: ?>
            <div class="table-wrap">
              <table class="portal-table">
                <thead><tr><th>Member</th><th>Username</th><th>Role</th><th>Status</th><th>Update Access</th><th>Reset Password</th><th>Remove</th></tr></thead>
                <tbody>
                  <?php foreach ($usersList as $u): ?>
                    <?php
                      $uid = (string) ($u['id'] ?? '');
                      $uRole = (string) ($u['role'] ?? 'viewer');
                      $isActive = !empty($u['active']);
                      $isSelf = $uid === $currentUser['id'];
                    ?>
                    <tr>
                      <td><strong><?= silabs_esc((string) ($u['displayName'] ?? '')) ?></strong><?= $isSelf ? ' (You)' : '' ?></td>
                      <td><?= silabs_esc((string) ($u['username'] ?? '')) ?></td>
                      <td><span class="role-pill role-pill-<?= silabs_esc($uRole) ?>"><?= silabs_esc(strtoupper($uRole)) ?></span></td>
                      <td><span class="status-pill-ws <?= $isActive ? 'status-active' : 'status-disabled' ?>"><?= $isActive ? 'Active' : 'Disabled' ?></span></td>
                      <td>
                        <form method="post" class="user-actions-cell">
                          <input type="hidden" name="csrf_token" value="<?= silabs_esc((string) $_SESSION['csrf_token']) ?>">
                          <input type="hidden" name="action" value="user_update">
                          <input type="hidden" name="user_id" value="<?= silabs_esc($uid) ?>">
                          <select name="role" class="inline-select" aria-label="Role">
                            <option value="admin" <?= $uRole === 'admin' ? 'selected' : '' ?>>Admin</option>
                            <option value="editor" <?= $uRole === 'editor' ? 'selected' : '' ?>>Editor</option>
                            <option value="viewer" <?= $uRole === 'viewer' ? 'selected' : '' ?>>Viewer</option>
                          </select>
                          <select name="active" class="inline-select" aria-label="Status">
                            <option value="1" <?= $isActive ? 'selected' : '' ?>>Active</option>
                            <option value="0" <?= !$isActive ? 'selected' : '' ?>>Disabled</option>
                          </select>
                          <button class="portal-btn portal-btn-light portal-btn-sm" type="submit">Save</button>
                        </form>
                      </td>
                      <td>
                        <form method="post" class="user-actions-cell">
                          <input type="hidden" name="csrf_token" value="<?= silabs_esc((string) $_SESSION['csrf_token']) ?>">
                          <input type="hidden" name="action" value="user_reset_pw">
                          <input type="hidden" name="user_id" value="<?= silabs_esc($uid) ?>">
                          <input class="inline-pw-input" type="password" name="new_password" minlength="8" maxlength="128" required placeholder="New password">
                          <button class="portal-btn portal-btn-light portal-btn-sm" type="submit">Set</button>
                        </form>
                      </td>
                      <td>
                        <?php if (!$isSelf): ?>
                          <form method="post" class="inline-form">
                            <input type="hidden" name="csrf_token" value="<?= silabs_esc((string) $_SESSION['csrf_token']) ?>">
                            <input type="hidden" name="action" value="user_delete">
                            <input type="hidden" name="user_id" value="<?= silabs_esc($uid) ?>">
                            <button class="portal-btn portal-btn-danger portal-btn-sm" type="submit">Delete</button>
                          </form>
                        <?php else: ?>
                          <span class="notice-meta">Current session</span>
                        <?php endif; ?>
                      </td>
                    </tr>
                  <?php endforeach; ?>
                </tbody>
              </table>
            </div>
          <?php endif; ?>
        </section>
      <?php endif; ?>
    <?php endif; ?>
  </main>
</body>
</html>
