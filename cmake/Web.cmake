find_program(SQRCTL_NPM NAMES npm.cmd npm REQUIRED)
# Build in the binary tree; tracked web/dist stays available as a fallback.
set(SQRCTL_WEB_OUTPUT "${CMAKE_BINARY_DIR}/web")
file(GLOB_RECURSE web_sources CONFIGURE_DEPENDS
  "${PROJECT_SOURCE_DIR}/web/src/*" "${PROJECT_SOURCE_DIR}/web/public/*")
add_custom_command(OUTPUT "${CMAKE_BINARY_DIR}/web-dependencies.stamp"
  COMMAND "${SQRCTL_NPM}" ci --no-audit --no-fund --cache "${CMAKE_BINARY_DIR}/npm-cache"
  COMMAND "${CMAKE_COMMAND}" -E touch "${CMAKE_BINARY_DIR}/web-dependencies.stamp"
  DEPENDS "${PROJECT_SOURCE_DIR}/web/package.json" "${PROJECT_SOURCE_DIR}/web/package-lock.json"
  WORKING_DIRECTORY "${PROJECT_SOURCE_DIR}/web" VERBATIM)
add_custom_command(OUTPUT "${CMAKE_BINARY_DIR}/web-build.stamp"
  COMMAND "${SQRCTL_NPM}" run build -- --outDir "${SQRCTL_WEB_OUTPUT}" --emptyOutDir
  COMMAND "${CMAKE_COMMAND}" -E touch "${CMAKE_BINARY_DIR}/web-build.stamp"
  DEPENDS ${web_sources} "${CMAKE_BINARY_DIR}/web-dependencies.stamp"
    "${PROJECT_SOURCE_DIR}/web/index.html" "${PROJECT_SOURCE_DIR}/web/vite.config.ts"
    "${PROJECT_SOURCE_DIR}/web/vite.engine-plugin.ts" "${PROJECT_SOURCE_DIR}/web/tsconfig.json"
    "${PROJECT_SOURCE_DIR}/hosts/wasm/host.mjs" "${PROJECT_SOURCE_DIR}/hosts/wasm/control-worker.mjs"
    "${PROJECT_SOURCE_DIR}/hosts/wasm/worklet.mjs" "${PROJECT_SOURCE_DIR}/build/wasm/sqrctl.mjs"
    "${PROJECT_SOURCE_DIR}/build/wasm/sqrctl.wasm"
  WORKING_DIRECTORY "${PROJECT_SOURCE_DIR}/web" VERBATIM)
add_custom_target(sqrctl_web ALL DEPENDS "${CMAKE_BINARY_DIR}/web-build.stamp")
if(TARGET sqrctl_webserver)
  add_dependencies(sqrctl_webserver sqrctl_web)
endif()
install(DIRECTORY "${SQRCTL_WEB_OUTPUT}/" DESTINATION share/sqrctl/web)
