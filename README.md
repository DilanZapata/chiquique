# Accesos · Agropecuaria Chiquique

Portal de accesos a los sistemas de la empresa. Una sola página (`index.html`) con un apartado Admin protegido por clave para agregar, editar y eliminar accesos (icono + link).

## Desplegar en Dokploy

1. En Dokploy crea una **Application** y elige **GitHub** (o Git) como origen, con este repositorio y la rama `main`.
2. En **Build Type** elige **Dockerfile** (ruta `Dockerfile`, contexto `.`).
3. En **Domains** agrega tu dominio apuntando al **puerto 80** del contenedor y activa HTTPS (Let's Encrypt).
4. Pulsa **Deploy**.

No necesita variables de entorno ni volúmenes.

## Probar en local

```bash
docker build -t chiquique . && docker run --rm -p 8080:80 chiquique
```

Luego abre http://localhost:8080.

## Importante

- Los accesos y la clave se guardan en el **navegador** de quien usa la página (localStorage), no en el servidor. Cada navegador tiene su propia lista.
- Usa **Descargar respaldo** / **Cargar respaldo** en Admin para pasar tus accesos de un navegador a otro o al dominio nuevo.
