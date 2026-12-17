# Accesos · Agropecuaria Chiquique

Portal de accesos a los sistemas de la empresa: una página con los iconos de cada software y un apartado Admin protegido por clave para agregar, editar y eliminar accesos (icono + link).

- `index.html`: la página.
- `server.js`: servidor Node sin dependencias. Sirve la página, guarda los accesos en `/data/links.json` y valida la clave.

## Desplegar en Dokploy

1. Crea una **Application** con origen **GitHub**, este repositorio y la rama `main`.
2. **Build Type**: **Dockerfile** (ruta `Dockerfile`, contexto `.`).
3. **Environment**: agrega `ADMIN_PASSWORD` con la clave del admin. Sin ella el portal funciona, pero nadie puede entrar a Admin.
4. **Advanced → Volumes / Mounts**: agrega un **Volume Mount** con ruta en el contenedor `/data`. Ahí viven los accesos; sin este volumen se borran en cada despliegue.
5. **Domains**: tu dominio apuntando al **puerto 80** del contenedor, con HTTPS activado.
6. Pulsa **Deploy**.

Para cambiar la clave, cambia `ADMIN_PASSWORD` y vuelve a desplegar (cierra todas las sesiones abiertas).

## Variables

| Variable | Obligatoria | Por defecto | Para qué |
| --- | --- | --- | --- |
| `ADMIN_PASSWORD` | Sí | — | Clave del admin |
| `PORT` | No | `80` | Puerto del servidor |
| `DATA_DIR` | No | `/data` | Carpeta donde se guardan los accesos |

## Probar en local

```bash
ADMIN_PASSWORD=cambia-esto PORT=8080 DATA_DIR=./data node server.js
```

Luego abre http://localhost:8080. Necesita Node 18 o superior.

## Notas

- La sesión de admin dura 12 horas.
- Tras 8 claves incorrectas desde la misma IP, el acceso a Admin se bloquea 15 minutos.
- **Descargar respaldo** / **Cargar respaldo** en Admin guardan y restauran todos los accesos en un archivo.
