import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const screens = [
  "app/(tabs)/friends.tsx",
  "app/(tabs)/activity.tsx",
  "app/(tabs)/stories.tsx",
  "app/(tabs)/profile.tsx",
  "app/profile/[id].tsx",
];
const friendsSource = readFileSync("app/(tabs)/friends.tsx", "utf8");
const discoverSource = readFileSync("app/descubre.tsx", "utf8");
const scannerSource = readFileSync("app/scan-qr.tsx", "utf8");
const mapRouteSource = readFileSync("app/(tabs)/map.tsx", "utf8");
const mapScreenSource = readFileSync("components/social-map-screen.tsx", "utf8");
const eventsSource = readFileSync("components/events-screen.tsx", "utf8");
const tabsLayoutSource = readFileSync("app/(tabs)/_layout.tsx", "utf8");
const activitySource = readFileSync("app/(tabs)/activity.tsx", "utf8");
const loginSource = readFileSync("app/login.tsx", "utf8");
const callbackSource = readFileSync("app/auth/callback.tsx", "utf8");
const permissionsSource = readFileSync("components/permissions-onboarding.tsx", "utf8");
const chatSource = readFileSync("app/chat/[id].tsx", "utf8");
const messagesSource = readFileSync("app/messages/index.tsx", "utf8");

describe("contratos UX transversales", () => {
  it("mantiene refresh manual y feedback accesible en las superficies sociales", () => {
    for (const file of screens) {
      const source = readFileSync(file, "utf8");
      expect(source, file).toContain("RefreshControl");
      expect(source, file).toContain("accessibilityLabel");
      expect(source, file).toContain("isRefreshing");
    }
  });

	it("mantiene reintento accionable y touch targets de 44dp", () => {
    for (const file of screens.slice(0, 4)) {
      const source = readFileSync(file, "utf8");
      expect(source, file).toContain("Reintentar");
      expect(source, file).toMatch(/minHeight: 44|minWidth: 44/);
    }
	});

		it("mantiene un único contrato QR de perfil", () => {
			expect(friendsSource).toContain("socialsip://profile/");
			expect(friendsSource).not.toContain("tragos://profile/");
			expect(scannerSource).toContain('parsed.protocol === "socialsip:"');
		});

		it("organiza Amigos sin duplicar Chat ni Estados y reserva los FAB para la pestaña Amigos", () => {
			expect(friendsSource).toContain('(["friends", "requests"] as const)');
			expect(friendsSource).not.toContain("MessagesInboxScreen");
			expect(friendsSource).not.toContain("find_nearby_profiles");
			expect(discoverSource).toContain("find_nearby_profiles");
			expect(discoverSource).toContain("Descubrir cerca");
			expect(readFileSync("components/side-menu.tsx", "utf8")).toContain('row("Descubre", "globe-outline"');
			expect(friendsSource).toContain('position: "absolute", right: 16, bottom: 18');
		});

		it("no ofrece Chat desde el perfil público", () => {
			const profileSource = readFileSync("app/profile/[id].tsx", "utf8");
			expect(profileSource).not.toContain("markAsRead(profile.id)");
			expect(profileSource).not.toContain(">Chat</Text>");
		});

		it("expone la pantalla funcional del mapa en la ruta activa", () => {
			expect(mapRouteSource).toContain("SocialMapScreen");
			expect(mapRouteSource).not.toContain("NativeMap");
			expect(mapRouteSource).not.toContain("useGoogleProvider");
			expect(mapScreenSource).toContain("La conexión no permitió cargar los locales");
			expect(mapScreenSource).toContain("Reintentar");
		});

		it("protege login y modales contra teclado y safe areas de iOS", () => {
			expect(loginSource).toContain("<FormScrollView");
			expect(eventsSource).toContain("useSafeAreaInsets");
			expect(eventsSource).toContain("insets.top");
			expect(eventsSource).toContain("insets.bottom");
		});

		it("evita que el consentimiento y el mapa soliciten ubicación al mismo tiempo", () => {
			expect(tabsLayoutSource).toContain("refreshNow");
			expect(mapScreenSource).toContain("PermissionStatus.UNDETERMINED");
		});

	it("protege mutaciones de solicitudes y conserva datos ante errores", () => {
		expect(friendsSource).toContain("respondingRequestId");
		expect(friendsSource).toContain("disabled={respondingRequestId === request.id}");
		expect(friendsSource).toContain("requestsError");
		expect(discoverSource).toContain("No se pudieron buscar personas cercanas.");
	});

	it("no convierte una recarga fallida de Actividad en una lista vacía", () => {
		expect(activitySource).toContain("No se pudieron actualizar las notificaciones");
		expect(activitySource).toContain("Conservamos las novedades anteriores");
	});

	it("mantiene estados terminales y reintento seguro en autenticación y permisos", () => {
		expect(loginSource).toContain("accessibilityLabel=\"Email\"");
		expect(loginSource).toContain("No se pudo completar el acceso. Revisa tus datos e inténtalo de nuevo.");
		expect(callbackSource).toContain("clearTimeout(timeoutRef.current)");
		expect(callbackSource).toContain("status === \"error\"");
		expect(permissionsSource).toContain("isProcessing");
		expect(permissionsSource).toContain("No se pudo obtener el permiso de ubicación.");
	});

	it("distingue error de carga de chat y bandeja vacía", () => {
		expect(chatSource).toContain("No se pudo actualizar la conversación");
		expect(chatSource).toContain("Conservamos los mensajes anteriores");
		expect(chatSource).toContain('accessibilityLabel="Mensaje"');
		expect(messagesSource).toContain("No se pudo actualizar tus mensajes");
		expect(messagesSource).toContain("Reintentar");
	});
});
