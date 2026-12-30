"use client";

import {
  useState,
  useEffect,
  useCallback,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { useReducedMotion } from "@multica/core/appearance";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@multica/ui/components/ui/card";
import { AnimatedHeight } from "@multica/ui/components/ui/animated-height";
import { Input } from "@multica/ui/components/ui/input";
import { Button } from "@multica/ui/components/ui/button";
import { Label } from "@multica/ui/components/ui/label";
import { BorderBeam } from "@multica/ui/components/common/border-beam";
import { MulticaIcon } from "@multica/ui/components/common/multica-icon";
import { MulticaBleedMark, MulticaStarRow } from "@multica/ui/components/common/multica-graphics";
import { MulticaWordmark } from "@multica/ui/components/common/multica-wordmark";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@multica/ui/components/ui/input-otp";
import {
  ArrowLeft,
  CircleAlert,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  User as UserIcon,
} from "@multica/ui/icons";
import { UI_EASE_OUT, UI_MOTION_DURATION } from "@multica/ui/lib/motion";
import { cn } from "@multica/ui/lib/utils";
import { useAuthStore } from "@multica/core/auth";
import { useConfigStore } from "@multica/core/config";
import { workspaceKeys } from "@multica/core/workspace/queries";
import { api } from "@multica/core/api";
import type { User } from "@multica/core/types";
import { useT } from "../i18n";
import {
  validateCliCallback,
  formatCliCallbackHost,
  redirectToCliCallback,
} from "./cli-callback";
import { CliAuthorizeCard } from "./cli-authorize-card";
import {
  createGoogleOAuthState,
  type GoogleOAuthStateMetadata,
} from "./google-oauth-state";

export { validateCliCallback, formatCliCallbackHost, redirectToCliCallback };

const TERMS_URL = "https://multica.ai/terms";
const PRIVACY_URL = "https://multica.ai/privacy";
const OTP_ERROR_CLEAR_DELAY_MS = 260;

const PRIMARY_BUTTON_CLASS = "h-11 w-full rounded-xl text-body font-medium";
const SECONDARY_BUTTON_CLASS =
  "h-11 w-full rounded-xl border-input/80 bg-surface text-body font-medium shadow-surface hover:border-brand/30 hover:bg-surface-hover dark:bg-surface/50 dark:hover:bg-surface-hover";
const GHOST_BUTTON_CLASS =
  "h-9 w-full rounded-xl text-body text-muted-foreground hover:text-foreground";

// Types

interface GoogleAuthConfig {
  clientId: string;
  redirectUri: string;
  /** Metadata stored in browser sessionStorage bound to the random OAuth CSRF state. */
  statePayload?: GoogleOAuthStateMetadata;
}

interface CliCallbackConfig {
  /** Validated localhost callback URL */
  url: string;
  /** Opaque state to pass back to CLI */
  state: string;
}

interface LoginPageProps {
  /** Brand mark rendered above the card; defaults to the Multica lockup. */
  logo?: ReactNode;
  /** Called after successful login. The workspace list is seeded into React
   *  Query before this fires, so the caller can compute a destination URL. */
  onSuccess: () => void;
  /** Google OAuth config. Omit to disable Google login. */
  google?: GoogleAuthConfig;
  /** CLI callback config for authorizing CLI tools. */
  cliCallback?: CliCallbackConfig;
  /** Called after a token is obtained (e.g. to set cookies). */
  onTokenObtained?: () => void;
  /** Override Google login handler (e.g. desktop opens browser externally). When provided, renders the Google button even if `google` config is omitted. */
  onGoogleLogin?: () => void;
  /** Slot rendered at the bottom of the sign-in card, below the
   *  Google button. The web shell uses it for a "Prefer the desktop
   *  app?" prompt; desktop omits it (a download prompt inside the app
   *  would be absurd). */
  extra?: ReactNode;
}

// Component

export function LoginPage({
  logo,
  onSuccess,
  google,
  cliCallback,
  onTokenObtained,
  onGoogleLogin,
  extra,
}: LoginPageProps) {
  const { t } = useT("auth");
  const qc = useQueryClient();
  const reduceMotion = useReducedMotion();
  const [step, setStep] = useState<"email" | "code" | "password" | "register" | "cli_confirm">("email");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [otpShakeKey, setOtpShakeKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [showPassword, setShowPassword] = useState(false);
  const [existingUser, setExistingUser] = useState<User | null>(null);
  const otpInputRef = useRef<HTMLInputElement>(null);
  const otpClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelPendingOtpClear = useCallback(() => {
    if (otpClearTimerRef.current !== null) {
      clearTimeout(otpClearTimerRef.current);
      otpClearTimerRef.current = null;
    }
  }, []);

  useEffect(() => cancelPendingOtpClear, [cancelPendingOtpClear]);
  // Tracks how the session was detected so handleCliAuthorize uses the matching
  // token source (cookie → issueCliToken, localStorage → stored token,
  // verified → freshly verified OTP token awaiting explicit CLI confirmation).
  const authSourceRef = useRef<"cookie" | "localStorage" | "verified">("cookie");
  const pendingCliTokenRef = useRef<string | null>(null);
  // The last session ended because the server rejected its credential, not
  // because the user asked to leave. Without saying so, landing here reads as
  // the app having lost their work for no reason.
  const sessionExpired = useAuthStore((state) => state.expired);
  const accessNotAllowed = useAuthStore((state) => state.accessNotAllowed);
  const allowSignup = useConfigStore((s) => s.allowSignup);
  const setPasswordLoginEnabled = useConfigStore((s) => s.setPasswordLoginEnabled);
  // The Terms of Service cover the hosted service only; a self-hosted
  // instance is governed by its operator, so it shows no consent line.
  const hostedService = useConfigStore((s) => s.daemonSetupTarget === "cloud");
  const passwordLoginEnabled = useConfigStore((s) => s.passwordLoginEnabled);

  // Check for existing session when CLI callback is present.
  // Prioritises cookie auth (= current browser session) to avoid authorising
  // the CLI with a stale or mismatched localStorage token.
  useEffect(() => {
    if (!cliCallback) return;

    // Snapshot the token before probing. The probe below is *expected* to 401
    // for a token-mode session, and a 401 ends the session — clearing this
    // very key — so reading it after the probe would always come back null
    // and the fallback could never run.
    const storedToken = localStorage.getItem("multica_token");

    // Ensure no stale bearer token interferes — we want to test the cookie first.
    api.setToken(null);

    api
      .getMe()
      .then((user) => {
        authSourceRef.current = "cookie";
        setExistingUser(user);
        setStep("cli_confirm");
      })
      .catch(() => {
        // Cookie auth failed — fall back to the token this browser had.
        if (!storedToken) return;

        localStorage.setItem("multica_token", storedToken);
        api.setToken(storedToken);
        api
          .getMe()
          .then((user) => {
            authSourceRef.current = "localStorage";
            setExistingUser(user);
            setStep("cli_confirm");
          })
          .catch(() => {
            api.setToken(null);
            localStorage.removeItem("multica_token");
          });
      });
  }, [cliCallback]);

  // Cooldown timer for resend
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const handleSendCode = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      if (!email) {
        setError(t(($) => $.common.email_required));
        return;
      }
      setLoading(true);
      setError("");
      try {
        await useAuthStore.getState().sendCode(email);
        setStep("code");
        setCode("");
        setCooldown(60);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : `${t(($) => $.errors.send_failed)} ${t(($) => $.errors.server_unreachable)}`,
        );
      } finally {
        setLoading(false);
      }
    },
    [email, t],
  );

  const handlePasswordLogin = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      if (!username || !password) {
        setError(t(($) => $.errors.credentials_required));
        return;
      }
      setLoading(true);
      setError("");
      try {
        await useAuthStore.getState().loginWithPassword(username, password);
        const wsList = await api.listWorkspaces();
        qc.setQueryData(workspaceKeys.list(), wsList);
        onTokenObtained?.();
        onSuccess();
      } catch (err) {
        setError(err instanceof Error ? err.message : t(($) => $.errors.password_invalid));
      } finally {
        setLoading(false);
      }
    },
    [username, password, onSuccess, onTokenObtained, qc, t],
  );

  const handlePasswordSignup = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      if (!username || !password || !confirmPassword) {
        setError(t(($) => $.errors.credentials_required));
        return;
      }
      if (password !== confirmPassword) {
        setError(t(($) => $.register.password_mismatch));
        return;
      }
      setLoading(true);
      setError("");
      try {
        await useAuthStore
          .getState()
          .registerWithPassword(username, password);
        const wsList = await api.listWorkspaces();
        qc.setQueryData(workspaceKeys.list(), wsList);
        setPasswordLoginEnabled(true);
        onTokenObtained?.();
        onSuccess();
      } catch (err) {
        setError(err instanceof Error ? err.message : t(($) => $.errors.register_failed));
      } finally {
        setLoading(false);
      }
    },
    [username, password, confirmPassword, onSuccess, onTokenObtained, qc, setPasswordLoginEnabled, t],
  );

  const handleVerify = useCallback(
    async (value: string) => {
      if (value.length !== 6) return;
      setLoading(true);
      setError("");
      try {
        if (cliCallback) {
          // CLI path: verify credentials, then require an explicit confirmation
          // step showing the target callback host before redirecting the token.
          const { token, user } = await api.verifyCode(email, value);
          localStorage.setItem("multica_token", token);
          api.setToken(token);
          onTokenObtained?.();
          pendingCliTokenRef.current = token;
          authSourceRef.current = "verified";
          setExistingUser(user ?? ({ id: "", email, name: "" } as User));
          setStep("cli_confirm");
          setLoading(false);
          return;
        }

        // Normal path: seed the workspace list into the Query cache so the
        // caller's onSuccess can read it synchronously to compute a destination
        // URL (first workspace's slug, or /workspaces/new for zero-workspace
        // users).
        await useAuthStore.getState().verifyCode(email, value);
        const wsList = await api.listWorkspaces();
        qc.setQueryData(workspaceKeys.list(), wsList);
        onTokenObtained?.();
        onSuccess();
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : t(($) => $.errors.code_invalid),
        );
        setOtpShakeKey((k) => k + 1);
        setLoading(false);
        cancelPendingOtpClear();
        if (reduceMotion) {
          setCode("");
          queueMicrotask(() => otpInputRef.current?.focus());
        } else {
          // Keep the rejected digits visible in red while the 200ms shake plays,
          // then clear and refocus so the user can immediately retype.
          otpClearTimerRef.current = setTimeout(() => {
            otpClearTimerRef.current = null;
            setCode("");
            otpInputRef.current?.focus();
          }, OTP_ERROR_CLEAR_DELAY_MS);
        }
      }
    },
    [email, onSuccess, cliCallback, onTokenObtained, qc, t, reduceMotion, cancelPendingOtpClear],
  );

  const handleResend = async () => {
    if (cooldown > 0) return;
    setError("");
    try {
      await useAuthStore.getState().sendCode(email);
      setCooldown(60);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t(($) => $.errors.resend_failed),
      );
    }
  };

  const handleCliAuthorize = async () => {
    if (!cliCallback) return;
    setLoading(true);

    try {
      let token: string;

      if (authSourceRef.current === "verified") {
        const verifiedToken = pendingCliTokenRef.current;
        if (!verifiedToken) throw new Error("token missing");
        token = verifiedToken;
      } else if (authSourceRef.current === "localStorage") {
        // Session was detected via localStorage — reuse that token directly.
        const stored = localStorage.getItem("multica_token");
        if (!stored) throw new Error("token missing");
        token = stored;
      } else {
        // Session was detected via cookie — obtain a bearer token from the server.
        const res = await api.issueCliToken();
        token = res.token;
      }

      onTokenObtained?.();
      redirectToCliCallback(cliCallback.url, token, cliCallback.state);
    } catch {
      pendingCliTokenRef.current = null;
      setError(t(($) => $.errors.cli_auth_failed));
      setExistingUser(null);
      setStep("email");
      setLoading(false);
    }
  };

  const handleGoogleLogin = () => {
    if (onGoogleLogin) {
      onGoogleLogin();
      return;
    }
    if (!google) return;
    const state = createGoogleOAuthState(google.statePayload);
    const params = new URLSearchParams({
      client_id: google.clientId,
      redirect_uri: google.redirectUri,
      response_type: "code",
      scope: "openid email profile",
      access_type: "offline",
      prompt: "select_account",
      state,
    });
    // eslint-disable-next-line no-restricted-syntax -- web OAuth redirect; Desktop passes onGoogleLogin and returns above
    window.location.href = `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  };

  const activeStep =
    step === "cli_confirm" && existingUser && cliCallback
      ? "cli_confirm"
      : step === "register" && !cliCallback
        ? "register"
      : passwordLoginEnabled && !cliCallback && step === "email"
        ? "password"
      : step === "code"
        ? "code"
        : "email";

  useEffect(() => {
    setShowPassword(false);
  }, [activeStep]);

  return (
    <LoginShell>
      <LoginBrand logo={logo} />
      <Card
        className="relative z-10 w-full rounded-2xl border-surface-border/80 bg-surface/85 py-0 shadow-floating backdrop-blur-xl"
        data-slot="login-card"
      >
        <AnimatedHeight>
          <motion.div
            key={activeStep}
            data-slot="login-step-pane"
            data-step={activeStep}
            initial={reduceMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={
              reduceMotion
                ? { duration: 0 }
                : { duration: UI_MOTION_DURATION.fast, ease: UI_EASE_OUT }
            }
            className="flex flex-col gap-5 px-6 pb-6 pt-7 sm:px-7 sm:pb-7"
          >
            {activeStep === "cli_confirm" && existingUser && cliCallback ? (
              <CliAuthorizeCard
                embedded
                email={existingUser.email}
                callbackUrl={cliCallback.url}
                loading={loading}
                error={error}
                onAuthorize={handleCliAuthorize}
                secondaryLabel={t(($) => $.cli.different_account)}
                onSecondaryAction={() => {
                  cancelPendingOtpClear();
                  pendingCliTokenRef.current = null;
                  setExistingUser(null);
                  setError("");
                  setStep("email");
                }}
              />
            ) : activeStep === "register" ? (
              <>
                <CardHeader className="items-center gap-1.5 p-0 text-center">
                  <CardTitle className="text-display-sm font-semibold">
                    {t(($) => $.register.title)}
                  </CardTitle>
                  <CardDescription className="text-pretty">
                    {t(($) => $.register.description)}
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  <form id="password-signup-form" onSubmit={handlePasswordSignup} className="space-y-4">
                    <AuthField
                      id="signup-username"
                      label={t(($) => $.common.username)}
                      icon={<UserIcon />}
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      autoFocus
                      autoComplete="username"
                      required
                    />
                    <AuthField
                      id="signup-password"
                      label={t(($) => $.common.password)}
                      icon={<Lock />}
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="new-password"
                      required
                      trailing={
                        <PasswordToggle
                          visible={showPassword}
                          onToggle={() => setShowPassword((v) => !v)}
                        />
                      }
                    />
                    <AuthField
                      id="signup-confirm-password"
                      label={t(($) => $.common.confirm_password)}
                      icon={<Lock />}
                      type={showPassword ? "text" : "password"}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      autoComplete="new-password"
                      required
                    />
                    {error && <AuthError>{error}</AuthError>}
                  </form>
                </CardContent>
                <CardFooter className="flex flex-col gap-1.5 border-t-0 bg-transparent p-0">
                  <Button
                    type="submit"
                    form="password-signup-form"
                    variant="brand"
                    className={PRIMARY_BUTTON_CLASS}
                    size="lg"
                    disabled={!username || !password || !confirmPassword || loading}
                  >
                    {loading ? (
                      <>
                        <Loader2 className="animate-spin motion-reduce:animate-none" />
                        {t(($) => $.register.registering)}
                      </>
                    ) : (
                      t(($) => $.register.submit)
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className={GHOST_BUTTON_CLASS}
                    onClick={() => {
                      setError("");
                      setConfirmPassword("");
                      setPassword("");
                      setUsername("");
                      setStep(passwordLoginEnabled ? "password" : "email");
                    }}
                  >
                    {t(($) => $.register.back_to_login)}
                  </Button>
                </CardFooter>
              </>
            ) : activeStep === "password" ? (
              <>
                <CardHeader className="items-center gap-1.5 p-0 text-center">
                  <CardTitle className="text-display-sm font-semibold">
                    {t(($) => $.signin.title)}
                  </CardTitle>
                  <CardDescription className="text-pretty">
                    {t(($) => $.signin.password_description)}
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  <form id="password-login-form" onSubmit={handlePasswordLogin} className="space-y-4">
                    <AuthField
                      id="login-username"
                      label={t(($) => $.common.username)}
                      icon={<UserIcon />}
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      autoFocus
                      autoComplete="username"
                      required
                    />
                    <AuthField
                      id="login-password"
                      label={t(($) => $.common.password)}
                      icon={<Lock />}
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      required
                      trailing={
                        <PasswordToggle
                          visible={showPassword}
                          onToggle={() => setShowPassword((v) => !v)}
                        />
                      }
                    />
                    {error && <AuthError>{error}</AuthError>}
                  </form>
                </CardContent>
                <CardFooter className="flex flex-col gap-1.5 border-t-0 bg-transparent p-0">
                  <Button
                    type="submit"
                    form="password-login-form"
                    variant="brand"
                    className={PRIMARY_BUTTON_CLASS}
                    size="lg"
                    disabled={!username || !password || loading}
                  >
                    {loading ? (
                      <>
                        <Loader2 className="animate-spin motion-reduce:animate-none" />
                        {t(($) => $.signin.signing_in)}
                      </>
                    ) : (
                      t(($) => $.signin.login)
                    )}
                  </Button>
                  {allowSignup && !cliCallback && (
                    <Button
                      type="button"
                      variant="ghost"
                      className={GHOST_BUTTON_CLASS}
                      onClick={() => {
                        setError("");
                        setUsername("");
                        setPassword("");
                        setConfirmPassword("");
                        setStep("register");
                      }}
                    >
                      {t(($) => $.signin.register_link)}
                    </Button>
                  )}
                </CardFooter>
              </>
            ) : activeStep === "code" ? (
              <>
                <CardHeader className="items-center gap-1.5 p-0 text-center">
                  <CardTitle className="text-display-sm font-semibold">
                    {t(($) => $.verify.title)}
                  </CardTitle>
                  <CardDescription className="text-pretty">
                    {t(($) => $.verify.description, { email })}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col items-center gap-4 p-0">
                  <InputOTP
                    ref={otpInputRef}
                    autoFocus
                    maxLength={6}
                    value={code}
                    containerClassName="w-full"
                    aria-invalid={Boolean(error)}
                    invalidShakeKey={otpShakeKey}
                    onChange={(value) => {
                      cancelPendingOtpClear();
                      if (error) setError("");
                      setCode(value);
                      if (value.length === 6) handleVerify(value);
                    }}
                    disabled={loading}
                  >
                    <InputOTPGroup className="grid w-full grid-cols-6 gap-1.5 has-aria-invalid:border-transparent has-aria-invalid:ring-0 sm:gap-2">
                      {Array.from({ length: 6 }, (_, index) => (
                        <InputOTPSlot
                          key={index}
                          index={index}
                          className="h-12 w-full rounded-xl border border-input/80 bg-surface/60 text-title-sm font-medium first:rounded-l-xl first:border-l last:rounded-r-xl data-[active=true]:border-brand/60 data-[active=true]:ring-brand/20 dark:bg-surface/40"
                        />
                      ))}
                    </InputOTPGroup>
                  </InputOTP>
                  {error && <AuthError>{error}</AuthError>}
                  <div className="flex items-center gap-2 text-body text-muted-foreground">
                    <button
                      type="button"
                      onClick={handleResend}
                      disabled={cooldown > 0}
                      className="tabular-nums font-medium text-brand underline-offset-4 transition-colors hover:underline disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline"
                    >
                      {cooldown > 0
                        ? t(($) => $.verify.resend_cooldown, { seconds: cooldown })
                        : t(($) => $.verify.resend)}
                    </button>
                  </div>
                </CardContent>
                <CardFooter className="flex flex-col border-t-0 bg-transparent p-0">
                  <Button
                    type="button"
                    variant="ghost"
                    className={GHOST_BUTTON_CLASS}
                    onClick={() => {
                      cancelPendingOtpClear();
                      setStep("email");
                      setCode("");
                      setError("");
                    }}
                  >
                    <ArrowLeft />
                    {t(($) => $.common.back)}
                  </Button>
                </CardFooter>
              </>
            ) : (
              <>
                <CardHeader className="items-center gap-1.5 p-0 text-center">
                  <CardTitle className="text-display-sm font-semibold">
                    {t(($) => $.signin.title)}
                  </CardTitle>
                  <CardDescription className="text-pretty">
                    {t(($) => $.signin.description)}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-4 p-0">
                  {sessionExpired && (
                    <AuthNotice>
                      {accessNotAllowed
                        ? t(($) => $.errors.access_not_allowed)
                        : t(($) => $.errors.session_expired)}
                    </AuthNotice>
                  )}
                  <form id="login-form" onSubmit={handleSendCode} className="space-y-4">
                    <AuthField
                      id="login-email"
                      label={t(($) => $.common.email)}
                      icon={<Mail />}
                      type="email"
                      placeholder={t(($) => $.common.email_placeholder)}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      autoFocus
                      autoComplete="email"
                      required
                    />
                    {error && <AuthError>{error}</AuthError>}
                  </form>
                </CardContent>
                <CardFooter className="flex flex-col gap-2 border-t-0 bg-transparent p-0">
                  <Button
                    type="submit"
                    form="login-form"
                    variant="brand"
                    className={PRIMARY_BUTTON_CLASS}
                    size="lg"
                    disabled={!email || loading}
                  >
                    {loading ? (
                      <>
                        <Loader2 className="animate-spin motion-reduce:animate-none" />
                        {t(($) => $.signin.sending)}
                      </>
                    ) : (
                      t(($) => $.signin.login)
                    )}
                  </Button>
                  {(google || onGoogleLogin) && (
                    <Button
                      type="button"
                      variant="outline"
                      className={SECONDARY_BUTTON_CLASS}
                      size="lg"
                      onClick={handleGoogleLogin}
                      disabled={loading}
                    >
                      <svg className="size-4" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                          fill="#4285F4"
                        />
                        <path
                          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                          fill="#34A853"
                        />
                        <path
                          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                          fill="#FBBC05"
                        />
                        <path
                          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                          fill="#EA4335"
                        />
                      </svg>
                      {t(($) => $.signin.google)}
                    </Button>
                  )}
                  {extra && <div className="w-full pt-1 text-center">{extra}</div>}
                  {allowSignup && !cliCallback && (
                    <Button
                      type="button"
                      variant="ghost"
                      className={GHOST_BUTTON_CLASS}
                      onClick={() => {
                        setError("");
                        setEmail("");
                        setUsername("");
                        setPassword("");
                        setConfirmPassword("");
                        setStep("register");
                      }}
                    >
                      {t(($) => $.signin.register_link)}
                    </Button>
                  )}
                </CardFooter>
              </>
            )}
          </motion.div>
        </AnimatedHeight>
        <BorderBeam variant="brand" />
      </Card>
      {(activeStep === "email" || activeStep === "register") && hostedService && <TermsConsent />}
    </LoginShell>
  );
}

function LoginShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative isolate flex min-h-svh flex-col items-center justify-center overflow-hidden bg-background px-4 py-10">
      <LoginAtmosphere />
      <div className="relative z-10 flex w-full max-w-[25rem] flex-col items-center gap-5">
        {children}
      </div>
    </div>
  );
}

function LoginBrand({ logo }: { logo?: ReactNode }) {
  return (
    <div
      className="flex min-h-10 items-center justify-center gap-3"
      data-slot="login-brand"
    >
      {logo ?? (
        <>
          <MulticaIcon mode="intro" size={40} />
          <MulticaWordmark aria-hidden="true" className="h-[22px] text-foreground" />
        </>
      )}
    </div>
  );
}

function AuthField({
  id,
  label,
  icon,
  trailing,
  className,
  ...inputProps
}: ComponentProps<typeof Input> & {
  id: string;
  label: string;
  icon: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-label font-medium text-foreground/85">
        {label}
      </Label>
      <div className="group relative">
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground transition-colors group-focus-within:text-brand [&_svg]:size-4">
          {icon}
        </span>
        <Input
          id={id}
          className={cn(
            "h-11 rounded-xl border-input/80 bg-surface/60 pl-9 pr-3 hover:border-brand/40 focus-visible:border-brand/60 focus-visible:ring-brand/20 dark:bg-surface/40",
            trailing && "pr-11",
            className,
          )}
          {...inputProps}
        />
        {trailing}
      </div>
    </div>
  );
}

function PasswordToggle({
  visible,
  onToggle,
}: {
  visible: boolean;
  onToggle: () => void;
}) {
  const { t } = useT("auth");
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={
        visible
          ? t(($) => $.common.hide_password)
          : t(($) => $.common.show_password)
      }
      className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-inset focus-visible:outline-none"
    >
      {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
    </button>
  );
}

function AuthError({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="flex w-full items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2.5 text-body text-destructive"
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 text-pretty">{children}</span>
    </div>
  );
}

function AuthNotice({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="flex w-full items-start gap-2 rounded-xl border border-warning/25 bg-warning/8 px-3 py-2.5 text-label text-foreground"
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
      <span className="min-w-0 text-pretty">{children}</span>
    </div>
  );
}

function LoginAtmosphere() {
  return (
    <div
      aria-hidden="true"
      data-slot="login-atmosphere"
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
    >
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,color-mix(in_oklch,var(--brand)_12%,transparent),transparent_48%)]" />
      <div className="absolute -left-[18%] top-[16%] size-[34rem] rounded-full bg-[radial-gradient(circle,color-mix(in_oklch,var(--brand)_10%,transparent),transparent_68%)]" />
      <div className="absolute -right-[20%] bottom-[8%] size-[38rem] rounded-full bg-[radial-gradient(circle,color-mix(in_oklch,var(--brand)_8%,transparent),transparent_68%)]" />
      <div className="absolute inset-0 opacity-40 [background-image:radial-gradient(color-mix(in_oklch,var(--brand)_28%,transparent)_1px,transparent_1px)] [background-size:24px_24px] [mask-image:radial-gradient(ellipse_at_center,black_12%,transparent_78%)]" />
      <div className="absolute left-1/2 top-1/2 size-[min(88vw,48rem)] -translate-x-1/2 -translate-y-1/2 rounded-full border border-brand/8" />
      <div className="absolute left-1/2 top-1/2 size-[min(64vw,34rem)] -translate-x-1/2 -translate-y-1/2 rounded-full border border-brand/6" />
      <MulticaBleedMark className="absolute -top-[15rem] left-1/2 size-[34rem] -translate-x-1/2 text-brand/8" />
      <MulticaBleedMark className="absolute -bottom-[13rem] -left-[12rem] size-[28rem] rotate-45 text-brand/5" />
      <div className="absolute left-[13%] top-[27%] size-2 rounded-full bg-brand/55 shadow-[0_0_24px_color-mix(in_oklch,var(--brand)_55%,transparent)]" />
      <div className="absolute right-[16%] top-[41%] size-1.5 rounded-full bg-brand/40 shadow-[0_0_18px_color-mix(in_oklch,var(--brand)_45%,transparent)]" />
      <MulticaStarRow count={7} className="absolute bottom-8 left-1/2 w-28 -translate-x-1/2 text-brand/25" />
    </div>
  );
}

function TermsConsent() {
  const { t } = useT("auth");
  // Each link stays on one line so the sentence never breaks inside a name.
  const linkClassName =
    "whitespace-nowrap underline decoration-muted-foreground/40 underline-offset-4 hover:text-foreground hover:decoration-foreground/60";
  return (
    <p className="max-w-xs text-balance text-center text-caption text-muted-foreground">
      {t(($) => $.signin.consent.prefix)}
      <a href={TERMS_URL} target="_blank" rel="noopener noreferrer" className={linkClassName}>
        {t(($) => $.signin.consent.terms)}
      </a>
      {t(($) => $.signin.consent.and)}
      <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer" className={linkClassName}>
        {t(($) => $.signin.consent.privacy)}
      </a>
      {t(($) => $.signin.consent.suffix)}
    </p>
  );
}
