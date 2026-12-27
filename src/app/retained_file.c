/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * The map of retained values (05 §2.4). See app/retained_file.h.
 */
#include "app/retained_file.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#include "cJSON.h"
#include "graphs/retain.h"
#include "platform/pal.h"
#include "system/log.h"

/* The names of the array block, each with its NUL, one after the other, into
 * a heap buffer of *len bytes. NULL if it is not one or more names, or
 * without memory. */
static char *read_path(const cJSON *block, size_t *len, uint32_t *depth)
{
	*len = 0;
	*depth = 0;
	const cJSON *n;
	if (!cJSON_IsArray(block))
		return NULL;
	cJSON_ArrayForEach(n, block)
	{
		if (!cJSON_IsString(n) || n->valuestring[0] == '\0')
			return NULL;
		*len += strlen(n->valuestring) + 1;
		(*depth)++;
	}
	char *path = *len > 0 ? malloc(*len) : NULL;
	size_t at = 0;
	if (path == NULL)
		return NULL;
	cJSON_ArrayForEach(n, block)
	{
		size_t k = strlen(n->valuestring) + 1;
		memcpy(path + at, n->valuestring, k);
		at += k;
	}
	return path;
}

static bool read_entry(Retain *r, const cJSON *e)
{
	const cJSON *process = cJSON_GetObjectItemCaseSensitive(e, "process");
	const cJSON *ring = cJSON_GetObjectItemCaseSensitive(e, "ring");
	if (!cJSON_IsString(process) || !graph_id_valid(process->valuestring) ||
	    !cJSON_IsNumber(ring) || !(ring->valuedouble >= 0 && ring->valuedouble < UINT16_MAX) ||
	    ring->valuedouble != floor(ring->valuedouble))
		return false;
	size_t len;
	uint32_t depth;
	char *path = read_path(cJSON_GetObjectItemCaseSensitive(e, "block"), &len, &depth);
	bool ok = path != NULL && retain_restore(r, (uint32_t)ring->valuedouble,
						 process->valuestring, path, len, depth);
	free(path);
	return ok;
}

void retained_file_load(const GraphFiles *gf)
{
	Retain *r = gf->gs->rt->retain;
	char path[PAL_PATH_MAX];
	if (r == NULL ||
	    graph_files_top_path(gf, RETAINED_FILE_NAME, path, sizeof(path)) != GRAPH_FILES_OK ||
	    !pal_storage_exists(path))
		return;
	char *text;
	size_t len;
	if (graph_files_read(path, HAKKAS_RETAINED_FILE_MAX, &text, &len) != GRAPH_FILES_OK)
		return; /* logged */
	cJSON *root = cJSON_ParseWithLength(text, len);
	free(text);
	const cJSON *rings = cJSON_GetObjectItemCaseSensitive(root, "rings");
	if (!cJSON_IsArray(rings))
		log_warn("%s: not a map of retained values: none is restored", path);
	size_t i = 0;
	const cJSON *e;
	cJSON_ArrayForEach(e, rings)
	{
		if (!read_entry(r, e))
			log_warn("%s: rings[%zu] skipped", path, i);
		i++;
	}
	cJSON_Delete(root);
}

/* e as an object of the map, or NULL without memory. */
static cJSON *entry_json(const RetainEntry *e)
{
	cJSON *o = cJSON_CreateObject();
	cJSON *block = NULL;
	bool ok = o != NULL && cJSON_AddStringToObject(o, "process", e->process) != NULL &&
		  (block = cJSON_AddArrayToObject(o, "block")) != NULL;
	const char *name = e->path;
	for (uint32_t d = 0; ok && d < e->depth; d++, name += strlen(name) + 1) {
		cJSON *n = cJSON_CreateString(name);
		ok = n != NULL && cJSON_AddItemToArray(block, n);
	}
	if (ok && cJSON_AddNumberToObject(o, "ring", e->ring) != NULL)
		return o;
	cJSON_Delete(o);
	return NULL;
}

enum graph_files_status retained_file_save(const GraphFiles *gf)
{
	const Retain *r = gf->gs->rt->retain;
	char path[PAL_PATH_MAX];
	if (r == NULL)
		return GRAPH_FILES_OK;
	if (graph_files_top_path(gf, RETAINED_FILE_NAME, path, sizeof(path)) != GRAPH_FILES_OK)
		return GRAPH_FILES_ERR_INVALID;
	cJSON *root = cJSON_CreateObject();
	cJSON *rings = cJSON_AddArrayToObject(root, "rings");
	bool ok = rings != NULL, any = false;
	for (const RetainEntry *e = retain_entries(r); ok && e != NULL; e = e->next) {
		if (e->process == NULL)
			continue; /* its process was not saved since */
		any = true;
		cJSON *o = entry_json(e);
		ok = o != NULL && cJSON_AddItemToArray(rings, o);
	}
	char *text = ok ? cJSON_PrintUnformatted(root) : NULL;
	cJSON_Delete(root);
	if (text == NULL) {
		log_error("cannot save the map of retained values: out of memory");
		return GRAPH_FILES_ERR_NO_MEMORY;
	}
	enum pal_err err = any ? pal_storage_write(path, text, strlen(text))
			       : pal_storage_remove(path);
	free(text);
	if (err == PAL_OK || (!any && err == PAL_ERR_NOT_FOUND))
		return GRAPH_FILES_OK;
	log_error("cannot %s %s: %s", any ? "write" : "remove", path, pal_err_str(err));
	return GRAPH_FILES_ERR_STORAGE;
}
