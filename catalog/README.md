# Catálogo comunitario

Perfiles compartidos por usuarios de Decky Game Profiles. El plugin los muestra en **Perfiles compartidos → Catálogo comunitario**, con los del juego abierto primero.

## Cómo añadir un perfil

- **Desde el plugin:** *Compartir perfil → Publicar en el catálogo* abre un issue con el código ya rellenado. Hace falta una cuenta de GitHub. El workflow `Catalog` lo revisa automáticamente:
  - Si pasa, lo publica y cierra el issue.
  - Si no, comenta qué falló y espera a un mantenedor. Editar el issue con un código nuevo lo revisa otra vez.

  Las reglas están en el README principal.
- **Por PR:** añade el JSON del perfil (el archivo que guarda *Guardar archivo*) en `profiles/<appid>/<nombre>.json`. El nombre lleva solo minúsculas, números y guiones. Con `python3 scripts/catalog.py add < archivo` se coloca solo.

No edites `index.json` ni `games/`: los genera `python3 scripts/catalog.py build` (y el workflow, al hacer push).

## Mantenedores

- `catalog-approved`: publica un envío que no pasó la revisión automática.
- `catalog-remove` (en el issue del envío): retira sus perfiles del catálogo.
