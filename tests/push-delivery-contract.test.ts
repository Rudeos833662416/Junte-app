import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const clientSource = readFileSync(resolve(process.cwd(), "lib/push-notifications.ts"), "utf8");
const functionSource = readFileSync(resolve(process.cwd(), "supabase/functions/notify-activity/index.ts"), "utf8");
const onboardingSource = readFileSync(resolve(process.cwd(), "components/permissions-onboarding.tsx"), "utf8");
const layoutSource = readFileSync(resolve(process.cwd(), "app/_layout.tsx"), "utf8");
const migrationSource = readFileSync(resolve(process.cwd(), "supabase/migrations/0042_friend_controls_and_push_guards.sql"), "utf8");
const chatMigrationSource = readFileSync(resolve(process.cwd(), "supabase/migrations/0045_notification_chat_link.sql"), "utf8");
const deviceMigrationSource = readFileSync(resolve(process.cwd(), "supabase/migrations/0053_push_token_installations.sql"), "utf8");

describe("contrato de entrega push", () => {
  it("persiste un diagnóstico por etapa y expone cómo recuperar el último error", () => {
    expect(clientSource).toContain("getPushRegistrationDiagnostic");
    expect(clientSource).toContain("savePushDiagnostic");
    expect(clientSource).toContain('stage: "permission"');
    expect(clientSource).toContain('stage = "supabase"');
    expect(clientSource).toContain('stage = "expo_token"');
  });

  it("registra una vez por usuario y no reintenta al volver a primer plano", () => {
    expect(layoutSource).not.toContain("AppState.addEventListener");
    expect(layoutSource).toContain("registerPushNotifications(userId)");
    expect(layoutSource).toContain("claimNewDeviceToken(deviceToken.data)");
    expect(layoutSource).toContain("}, [router, userId]);");
  });

  it("configura el handler de presentación antes de registrar el token", () => {
    expect(layoutSource).toContain("setupNotificationHandler");
    expect(layoutSource).toContain("setupNotificationHandler();");
    expect(clientSource).toContain("safeSetNotificationCategory");
  });

  it("muestra al usuario dónde falló el registro y permite reintentarlo", () => {
    expect(onboardingSource).toContain("getPushRegistrationDiagnostic");
    expect(onboardingSource).toContain("Alert.alert");
    expect(onboardingSource).toContain("Reintentar");
  });

  it("envía contenido visible también para acciones interactivas", () => {
    expect(functionSource).toContain("title:");
    expect(functionSource).toContain("body,");
    expect(functionSource).toContain('sound: "default"');
    expect(functionSource).toContain("channelId,");
    expect(functionSource).toContain("categoryId");
    expect(functionSource).not.toContain('...(isInteractive ? { _contentAvailable: true, data }');
    expect(functionSource).toContain("richContent");
    expect(functionSource).toContain("isInteractive");
    expect(functionSource).toContain("android: {");
    expect(functionSource).toContain("actions:");
    expect(functionSource).toContain("avatarUrl");
  });

  it("protege la audiencia de brindis y permite controles de amistad", () => {
    expect(migrationSource).toContain("friendships_delete_related");
    expect(migrationSource).toContain("friendship_blocked");
    expect(migrationSource).toContain("<> new.user_id");
  });

  it("acepta o rechaza solicitudes desde el push y abre el perfil al tocarlo", () => {
    expect(clientSource).toContain('identifier: "ACCEPT_FRIEND"');
    expect(clientSource).toContain('identifier: "REJECT_FRIEND"');
    expect(layoutSource).toContain('response.actionIdentifier === "ACCEPT_FRIEND"');
    expect(layoutSource).toContain('response.actionIdentifier === "REJECT_FRIEND"');
    expect(layoutSource).toContain("Notifications.DEFAULT_ACTION_IDENTIFIER");
    expect(layoutSource).toContain("const route = routeForNotification(data)");
    expect(layoutSource).toContain("if (route) router.push(route as never)");
  });

  it("mantiene el contrato canónico contra auto-notificaciones y conserva el enlace al chat", () => {
    expect(functionSource).toContain("actorId === recipientId");
    expect(functionSource).toContain('reason: "self_activity"');
    expect(functionSource).toContain("DeviceNotRegistered");
    expect(functionSource).toContain('onConflict: "delivery_key,token_id"');
    expect(chatMigrationSource).toContain("direct_message_id");
    expect(chatMigrationSource).toContain("new.id");
  });

  it("registra cada instalación y entrega a todos sus dispositivos activos", () => {
    expect(clientSource).toContain("installation_id");
    expect(clientSource).toContain("SecureStore.getItemAsync");
    expect(clientSource).toContain('supabase.rpc("upsert_push_token"');
    expect(clientSource).not.toContain('from("push_tokens").upsert');
    expect(functionSource).toContain("installation_id");
    expect(functionSource).not.toContain("latestByPlatform");
    expect(deviceMigrationSource).toContain("drop index if exists public.push_tokens_user_platform_unique");
    expect(deviceMigrationSource).toContain("push_tokens_installation_unique");
  });

  it("expone desbloqueo persistente y un único acceso para conectar por QR", () => {
    const profileSource = readFileSync(resolve(process.cwd(), "app/profile/[id].tsx"), "utf8");
    const friendsSource = readFileSync(resolve(process.cwd(), "app/(tabs)/friends.tsx"), "utf8");
    expect(profileSource).toContain("unblockUser");
    expect(profileSource).toContain('.delete()');
    expect(profileSource).toContain("Desbloquear");
    expect(friendsSource).toContain("Conectar con QR");
    expect(friendsSource).toContain("Escanear QR");
    expect(friendsSource).not.toContain("Mostrar mi QR");
  });
});
