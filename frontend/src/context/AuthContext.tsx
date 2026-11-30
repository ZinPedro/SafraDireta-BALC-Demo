import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { clearSession, getSession, saveSession, subscribeSession, updateSession } from "./session";
import { AuthContext } from "./authContext";
import type { AuthContextValue } from "./authContext";
import {
  listarEmpresasAdmin,
  obterStatusGovernancaProdutor,
  removerProdutorDaGovernanca,
} from "../features/admin/adminStorage";
import { listarMeusAnuncios } from "../features/ads/adsStorage";

export function AuthProvider({ children }: { children: ReactNode }) {
  const session = useSyncExternalStore(subscribeSession, getSession, () => null);

  // Revalida a sessão guardada e completa o estado de vendedor via GET /api/auth/me.
  const token = session?.token;
  useEffect(() => {
    if (!token) return;
    // Sessão administrativa local do backoffice não deve ser validada contra /api/auth/me
    if (session?.conta?.tipo === "ADMIN" || token.startsWith("admin-")) return;

    const controller = new AbortController();
    fetch("/api/auth/me", { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
      .then(async (response) => {
        if (getSession()?.token !== token) return;
        if (response.status === 401) return clearSession();
        if (!response.ok) return;
        const data = await response.json();
        if (getSession()?.token !== token) return;

        const avatarUrl =
          data.conta?.avatar_url ||
          data.conta?.avatarUrl ||
          (data.conta?.id ? localStorage.getItem(`safradireta_avatar_${data.conta.id}`) : null) ||
          getSession()?.avatarUrl ||
          undefined;
        let resolvedVendedorEstado = data.vendedor?.estado ?? null;

        if (data.conta?.id) {
          if (data.conta.tipo === "PF" && !resolvedVendedorEstado) {
            // Conta PF sem habilitação no banco é estritamente compradora
            removerProdutorDaGovernanca(data.conta.id);
          } else {
            const statusGov = obterStatusGovernancaProdutor(data.conta.id);
            if (statusGov?.estado === "BANIDO") {
              resolvedVendedorEstado = "BANIDO";
            } else if (statusGov?.estado === "SUSPENSO") {
              resolvedVendedorEstado = "SUSPENSO";
            } else if (data.conta.tipo === "PJ") {
              const pjEmpresas = listarEmpresasAdmin();
              const pjAprovada = pjEmpresas.find(
                (e) =>
                  (e.id === data.conta.id ||
                    (e.cnpj &&
                      data.conta.cpf_cnpj &&
                      e.cnpj.replace(/\D/g, "") === data.conta.cpf_cnpj.replace(/\D/g, ""))) &&
                  e.estado === "APROVADA"
              );
              if (pjAprovada || statusGov?.estado === "HABILITADO") {
                resolvedVendedorEstado = "HABILITADO";
              }
            }
          }
        }

        updateSession({
          conta: data.conta,
          vendedorEstado: resolvedVendedorEstado,
          avatarUrl,
        });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [token, session?.conta?.tipo]);

  // Sincroniza o login realizado pelo Modo Cofre do BALC com a sessão ativa do SafraDireta.
  useEffect(() => {
    const handleBalcAuthSync = (event: Event) => {
      const detail = (event as CustomEvent<{
        token?: string;
        conta?: {
          id: string;
          tipo: string;
          nome: string;
          email: string;
          telefone?: string;
          avatar_url?: string | null;
          avatarUrl?: string | null;
        };
        vendedor?: { estado?: "PENDENTE" | "HABILITADO" | "REJEITADO" | "SUSPENSO" | "BANIDO" | null };
      }>).detail;

      if (!detail?.token || !detail?.conta?.id) return;
      saveSession(
        detail.token,
        detail.conta,
        detail.vendedor?.estado ?? null,
        detail.conta.avatar_url || detail.conta.avatarUrl || undefined
      );
    };

    const handleBalcLogout = () => {
      clearSession();
    };

    const handleBalcSellerEnabled = () => {
      updateSession({ vendedorEstado: "HABILITADO" });
    };

    window.addEventListener("balc:auth-sync", handleBalcAuthSync);
    window.addEventListener("balc:auth-logout", handleBalcLogout);
    window.addEventListener("balc:seller-enabled", handleBalcSellerEnabled);
    return () => {
      window.removeEventListener("balc:auth-sync", handleBalcAuthSync);
      window.removeEventListener("balc:auth-logout", handleBalcLogout);
      window.removeEventListener("balc:seller-enabled", handleBalcSellerEnabled);
    };
  }, []);

  // Mantém o BALC sincronizado com a sessão atual do SafraDireta (inclusive após F5 ou logout).
  useEffect(() => {
    const publishAuth = () => {
      window.dispatchEvent(
        new CustomEvent("balc:host-auth", {
          detail: { token: session?.token ?? null },
        })
      );
    };

    publishAuth();
    window.addEventListener("balc:request-auth", publishAuth);
    return () => window.removeEventListener("balc:request-auth", publishAuth);
  }, [session?.token]);

  // Publica um resumo leve dos anúncios do usuário logado para o BALC identificar lotes específicos (ex: editar).
  useEffect(() => {
    let active = true;
    const publishContext = async () => {
      let meusAnuncios: Array<Record<string, unknown>> = [];
      if (session?.conta?.id) {
        try {
          const ads = await listarMeusAnuncios(session.conta.id);
          meusAnuncios = ads.slice(0, 25).map((ad) => ({
            id: ad.id,
            titulo: ad.titulo,
            categoria: ad.categoria,
            cultura: ad.categoria === "GRAOS" ? ad.cultura : undefined,
            especie: ad.categoria === "ANIMAL" ? ad.especie : undefined,
            quantidadeSacas: ad.categoria === "GRAOS" ? ad.quantidadeSacas : undefined,
            quantidadeCabecas: ad.categoria === "ANIMAL" ? ad.quantidadeCabecas : undefined,
            precoTotal: ad.precoTotal,
            cidade: ad.cidade,
            uf: ad.uf,
            status: ad.status,
          }));
        } catch {
          meusAnuncios = [];
        }
      }
      if (!active) return;
      window.dispatchEvent(
        new CustomEvent("balc:host-context", {
          detail: {
            rotaAtual: window.location.pathname + window.location.search,
            vendedorEstado: session?.vendedorEstado ?? null,
            meusAnuncios,
          },
        })
      );
    };

    void publishContext();
    window.addEventListener("balc:request-context", publishContext);
    window.addEventListener("storage", publishContext);
    return () => {
      active = false;
      window.removeEventListener("balc:request-context", publishContext);
      window.removeEventListener("storage", publishContext);
    };
  }, [session?.conta?.id, session?.vendedorEstado]);

  const signOut = useCallback(async () => {
    const current = getSession();
    clearSession();
    if (!current) return;
    try {
      await fetch("/api/auth/logout", { method: "POST", headers: { Authorization: `Bearer ${current.token}` } });
    } catch {
      // A sessão local já foi encerrada; a revogação no servidor é best effort.
    }
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    session,
    signIn: saveSession,
    signOut,
    setAvatar: (url) => updateSession({ avatarUrl: url }),
    setVendedorEstado: (estado) => updateSession({ vendedorEstado: estado }),
  }), [session, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
