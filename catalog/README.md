# Catálogo comunitario

Perfiles compartidos por usuarios de Decky Game Profiles. El plugin los muestra en **Perfiles compartidos → Catálogo comunitario**, con los del juego abierto primero.

## Cómo añadir un perfil

- **Desde el plugin:** *Compartir perfil → Publicar en el catálogo* abre un issue con el código ya rellenado. Hace falta una cuenta de GitHub. Un mantenedor lo revisa y, al ponerle la etiqueta `catalog-approved`, el workflow `Catalog` lo añade y cierra el issue.
- **Por PR:** añade el JSON del perfil (el archivo que guarda *Guardar archivo*) en `profiles/<appid>/<nombre>.json`. El nombre lleva solo minúsculas, números y guiones. Con `python3 scripts/catalog.py add < archivo` se coloca solo.

No edites `index.json` ni `games/`: los genera `python3 scripts/catalog.py build` (y el workflow, al hacer push).
