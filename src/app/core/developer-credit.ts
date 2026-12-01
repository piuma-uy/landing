/**
 * Crédito del desarrollador al final del pie (T122): para que quien se pregunte quién hizo el sitio
 * pueda escribirle. Un enlace común, sin scripts, fuentes ni imágenes de afuera.
 */
import type { SiteEnv } from "./legal-pages";

/**
 * Por ahora el crédito sale sólo en el entorno de prueba (SITE_ENV=dev). Para mostrarlo también en
 * prod (piuma.uy), pasarlo a true: no hace falta cambiar nada más.
 */
export const DEVELOPER_CREDIT_IN_PROD = false;

export interface DeveloperCredit {
  /** Texto antes del enlace. */
  text: string;
  /** Texto del enlace. */
  linkLabel: string;
  url: string;
}

export const DEVELOPER_CREDIT: DeveloperCredit = {
  text: "Sitio desarrollado por Guillermo Storace · ¿Querés una tienda como esta?",
  linkLabel: "Escribime en LinkedIn",
  url: "https://www.linkedin.com/in/guillermo-storace-alfaro/",
};

/** El crédito que muestra el pie en `env` (el de la app y el prerenderizado), o null. */
export const developerCredit = (
  env: SiteEnv,
  inProd = DEVELOPER_CREDIT_IN_PROD,
): DeveloperCredit | null => (env === "prod" && !inProd ? null : DEVELOPER_CREDIT);
