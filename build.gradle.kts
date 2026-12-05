// Root project — build aggregator only.
// Active module: :current (the MCP Task Orchestrator server)

plugins {
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.kotlin.serialization) apply false
    alias(libs.plugins.ktlint) apply false
}

allprojects {
    group = "io.github.jpicklyk"
    repositories {
        mavenCentral()
    }
}
