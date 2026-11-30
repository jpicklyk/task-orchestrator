package io.github.jpicklyk.mcptask.current.model.schema

/**
 * How a declared rule or skill list relates to the list a lower layer or a plugin default would otherwise supply.
 * [REPLACE] is a plain YAML list: it is the whole list. [ADD] is the `{ add: [..] }` object form: the entries extend
 * the list below (a lower config layer for the orchestrator binding, the plugin's defaults for a seat) and never
 * replace it. A list that is not declared has no mode; the mode fields default to [REPLACE].
 */
enum class BindingListMode { REPLACE, ADD }
