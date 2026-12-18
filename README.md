# GitHub 2FA TOTP 码自动发送到邮箱（EmailJS + Tampermonkey）

![Silence, Microsoft GitHub! I do not wish to be 2FA anymore. I just want to be vibe coding.](assets/github-2fa-vibe-coding.jpg)

> Microsoft GitHub 的 2FA 以及美国佬即将颁布的 KYC 法案就是狗屎。闭嘴 Microsoft GitHub，我不想再 2FA，我只想 vibe coding。

这个油猴脚本就是干这个的：在 GitHub 2FA 页面本地算 TOTP，然后用 EmailJS 把当前验证码和 30 秒后的下一轮验证码直接扔进你的邮箱。

![警告：本仓库的项目没有任何安全可言，仅适用于没有任何价值的GitHub账号，出事请自行承担责任。](assets/no-security-warning.svg)

- 版本：1.0.1
- 脚本：`github-2fa-emailjs.user.js`
- 仓库：公开分享版；每个人填自己的 Setup Key 和 EmailJS 配置。

## 目录

- [整体链路](#整体链路)
- [EmailJS 配置](#emailjs-配置)
- [油猴脚本对接](#油猴脚本对接)
- [常见故障排查](#常见故障排查)
- [备份与更新](#备份与更新)

## 整体链路

```text
GitHub 2FA 页面
  -> 油猴脚本本地计算 TOTP
  -> GM_xmlhttpRequest 调用 EmailJS API
  -> QQ 邮箱发信/收信
  -> 微信 QQ 邮箱提醒弹窗（可选）
```

## EmailJS 配置

### 第 1 步：获取 QQ 邮箱 16 位授权码

1. 电脑或手机浏览器（切桌面版）登录网页版 QQ 邮箱：<https://mail.qq.com>
2. 找到服务入口（旧版/新版界面不同）：
   - **新版界面**：右上角「设置（齿轮图标）」→ 左侧「账号与安全」→ 向下找到「POP3/IMAP/SMTP/Exchange/CardDAV/CalDAV 服务」。
   - **旧版界面**：顶部「设置」→「账户」标签页 → 向下找到「POP3/IMAP/SMTP/Exchange/CardDAV/CalDAV 服务」。
3. 开启并生成授权码：
   - 未开启：点「POP3/SMTP 服务」或「IMAP/SMTP 服务」后面的「开启」。
   - 已开启：点「管理服务」→「生成授权码」。
4. 按页面提示用密保手机发短信（或扫码）验证，完成后点「我已发送」。
5. 复制页面弹出的 **16 位纯字母授权码**并保存：
   - 这不是 QQ 登录密码。
   - 授权码只在弹窗里显示一次，关掉就看不到了；忘了只能重新生成。
   - 以后修改 QQ 密码时旧授权码可能失效，需要重新生成并到 EmailJS 更新。

### 第 2 步：在 EmailJS 绑定发信服务

1. 登录 EmailJS 后台：左侧「Email Services」→「Add New Service」。
2. 选择「QQ」或 Personal Services 里的「Custom SMTP」，填入：

   | 参数 | 值 |
   |---|---|
   | SMTP Server | `smtp.qq.com` |
   | Port | `465` |
   | Encryption | 勾选 `SSL/TLS` |
   | Username | 完整 QQ 邮箱地址，例如 `xxxxx@qq.com` |
   | Password | 第 1 步拿到的 16 位授权码 |

3. 点击「Create Service」，EmailJS 会发一封测试邮件确认连通。
4. 记下生成的 **Service ID**（形如 `service_xxxxxxx`）。

### 第 3 步：创建验证码邮件模板

1. 左侧「Email Templates」→「Create New Template」。
2. 模板里的 **To Email** 直接填你自己的 QQ 邮箱地址（自己给自己发）。
3. 邮件标题（Subject）填：

   ```text
   GitHub 2FA 验证码：{{code_now}}
   ```

4. 模板变量必须和脚本发送的 `template_params` 一致：

   | 变量 | 含义 |
   |---|---|
   | `{{code_now}}` | 当前有效的 6 位验证码 |
   | `{{expire_now}}` | 当前验证码过期时间（HH:MM:SS） |
   | `{{seconds_left}}` | 当前验证码剩余有效秒数 |
   | `{{code_next}}` | 下一组 6 位验证码，防卡点超时备用 |
   | `{{expire_next}}` | 下一组验证码的过期时间（HH:MM:SS） |

5. 模板代码二选一，推荐 HTML 版（微信/QQ 邮箱预览更清楚）：

**方案 A：HTML 模板**

```html
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 460px; margin: 0 auto; padding: 20px; background: #0d1117; color: #c9d1d9; border-radius: 10px; border: 1px solid #30363d;">
  <h3 style="margin: 0 0 12px 0; color: #f0f6fc; font-size: 16px;">GitHub 2FA 登录验证码</h3>
  <div style="background: #161b22; border: 1px solid #30363d; border-radius: 8px; padding: 16px; text-align: center; margin-bottom: 14px;">
    <div style="font-size: 12px; color: #8b949e; margin-bottom: 6px;">当前验证码（剩余 {{seconds_left}} 秒，有效至 {{expire_now}}）</div>
    <div style="font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #58a6ff;">{{code_now}}</div>
  </div>
  <div style="background: #161b22; border: 1px dashed #30363d; border-radius: 8px; padding: 12px; text-align: center;">
    <div style="font-size: 12px; color: #8b949e; margin-bottom: 4px;">下一组备用码（若当前码刚过期请填此码，有效至 {{expire_next}}）</div>
    <div style="font-size: 20px; font-weight: bold; letter-spacing: 4px; color: #56d364;">{{code_next}}</div>
  </div>
</div>
```

**方案 B：极简纯文本模板**

```text
GitHub 2FA 验证码：{{code_now}}
剩余有效时间：{{seconds_left}} 秒（有效至 {{expire_now}}）

下一组备用码：{{code_next}}（有效至 {{expire_next}}）
```

6. 点右上角「Save」保存，记下生成的 **Template ID**（形如 `template_xxxxxxx`）。

### 第 4 步：获取 Public Key 与安全模式设置

1. 左侧「Account」→「General」，复制 **Public Key**（脚本请求体里对应 `user_id` 字段）。
2. 左侧「Account」→「Security」：
   - 采用 **Hybrid** 模式。
   - **不要勾选**强制要求 Private Key（`Use Private Key`），否则油猴仅凭 Public Key 调用会报 403。
   - **Domain Allowlist 保持留空**，否则也可能被拦截报 403。

### 第 5 步：接口与额度备忘

- 调用接口：

  ```text
  POST https://api.emailjs.com/api/v1.0/email/send
  ```

- 请求格式：`application/json`，携带 `service_id`、`template_id`、`user_id`、`template_params`。
- 免费额度：每月 200 封邮件，超出会报 429；日常登录 GitHub 够用。

## 油猴脚本对接

1. 安装脚本：在 GitHub 打开 `github-2fa-emailjs.user.js`，点 **Raw**，Tampermonkey 会弹出安装页；如果油猴没有自动弹出，就下载文件后在 Tampermonkey 的 Utilities → Import from file 导入，或者新建脚本粘贴内容。
2. 在 GitHub 页面的脚本菜单打开配置面板，填写：
   - GitHub Setup Key（Base32 原始密钥）
   - EmailJS Service ID
   - EmailJS Template ID
   - EmailJS Public Key
3. 后续修改配置：点浏览器油猴扩展图标 → 在脚本菜单中点对应设置入口，重新唤起面板。
4. 首次发信时，油猴会弹出访问 `api.emailjs.com` 的跨域权限确认框，必须点 **「始终允许」**，否则后台发信会一直失败。
5. 脚本在 GitHub 2FA 验证页检测到输入框后显示发送按钮；自动发送默认开启，带 25 秒防抖，每次同时发送当前验证码和下一组验证码。
6. 隐私：所有参数只保存在油猴本地存储，源码里没有硬编码密钥；脚本也不会把配置上传到其他服务器。不要把配置同步到不可信设备。
7. 微信秒弹验证码（换手机重装微信时用）：微信「我 → 设置 → 通用 → 辅助功能 → QQ 邮箱提醒 → 启用」。

## 常见故障排查

1. **验证码计算不对、过不了验证**
   - 头号原因：系统时间误差超过 30 秒（双系统切换、关闭自动对时很常见）。打开系统「自动设置时间」同步一下。
2. **突然收不到邮件**
   - 检查 QQ 邮箱 16 位授权码是否因修改密码等原因失效。
   - 检查 EmailJS 当月 200 封免费额度是否用完（报 429）。
   - 检查 EmailJS Security 页面是否误开了 Private Key 或填了域名白名单（报 403）。
   - 检查油猴是否拦截了 `api.emailjs.com` 跨域请求。
3. **2FA 页面没有出现发送按钮**
   - GitHub 页面可能改版，脚本的 `#app_totp` / `input[name="app_otp"]` 检测选择器需要更新；也可以先用油猴菜单里的「立即发送一次验证码」。

## 备份与更新

- **Setup Key / 恢复码**：自己离线加密保存，不要放进仓库、聊天记录或截图里。
- **脚本文件**：`github-2fa-emailjs.user.js`，版本 `1.0.1`。
- **更新**：脚本头部已经带了 `@downloadURL` 和 `@updateURL`，指向本公开仓库；Tampermonkey 会按自己的周期检查更新。没生效就去 GitHub 重新点 Raw 安装，或者手动替换本地脚本。
