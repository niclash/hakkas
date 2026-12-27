/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * The user's names of the environment's channels (plan task 69). See
 * app/channel_names.h.
 */
#include "app/channel_names.h"

#include <stdlib.h>
#include <string.h>

#include "cJSON.h"
#include "hakkas_env.h"
#include "platform/pal.h"
#include "system/log.h"

bool channel_name_valid(const char *name)
{
	size_t len = strlen(name);
	if (len > CHANNEL_NAME_MAX)
		return false;
	for (size_t i = 0; i < len; i++) {
		unsigned char ch = (unsigned char)name[i];
		if (ch < 0x20 || ch == 0x7F)
			return false;
	}
	return true;
}

static ChannelName *find(const ChannelNames *names, const char *env, uint32_t index)
{
	for (size_t i = 0; i < names->count; i++) {
		ChannelName *n = &names->names[i];
		if (n->index == index && strcmp(n->env, env) == 0)
			return n;
	}
	return NULL;
}

const char *channel_names_get(const ChannelNames *names, const char *env, uint32_t index)
{
	const ChannelName *n = find(names, env, index);
	return n != NULL ? n->name : NULL;
}

static char *dup(const char *s)
{
	size_t size = strlen(s) + 1;
	char *copy = malloc(size);
	return copy != NULL ? memcpy(copy, s, size) : NULL;
}

bool channel_names_set(ChannelNames *names, const char *env, uint32_t index, const char *name)
{
	ChannelName *n = find(names, env, index);
	if (name[0] == '\0') {
		if (n == NULL)
			return true;
		free(n->env);
		free(n->name);
		size_t i = (size_t)(n - names->names);
		names->count--;
		memmove(n, n + 1, (names->count - i) * sizeof(*n));
		return true;
	}
	char *copy = dup(name);
	if (copy == NULL)
		return false;
	if (n != NULL) {
		free(n->name);
		n->name = copy;
		return true;
	}
	char *id = dup(env);
	ChannelName *grown =
		id != NULL ? realloc(names->names, (names->count + 1) * sizeof(*grown)) : NULL;
	if (grown == NULL) {
		free(id);
		free(copy);
		return false;
	}
	names->names = grown;
	grown[names->count++] = (ChannelName){id, index, copy};
	return true;
}

void channel_names_free(ChannelNames *names)
{
	for (size_t i = 0; i < names->count; i++) {
		free(names->names[i].env);
		free(names->names[i].name);
	}
	free(names->names);
	*names = (ChannelNames){0};
}

/* ---- The file ------------------------------------------------------------------------ */

static bool read_entry(ChannelNames *names, const cJSON *e)
{
	const cJSON *env = cJSON_GetObjectItemCaseSensitive(e, "env");
	const cJSON *index = cJSON_GetObjectItemCaseSensitive(e, "index");
	const cJSON *name = cJSON_GetObjectItemCaseSensitive(e, "name");
	if (!cJSON_IsString(env) || !graph_id_valid(env->valuestring) || !cJSON_IsString(name) ||
	    name->valuestring[0] == '\0' || !channel_name_valid(name->valuestring))
		return false;
	double v = 0;
	if (index != NULL) {
		v = cJSON_IsNumber(index) ? index->valuedouble : 0;
		if (!(v >= 1 && v <= HAKKAS_ENV_COUNT_MAX) || v != (double)(uint32_t)v)
			return false;
	}
	return channel_names_set(names, env->valuestring, (uint32_t)v, name->valuestring);
}

void channel_names_load(ChannelNames *names, const GraphFiles *gf)
{
	char path[PAL_PATH_MAX];
	if (graph_files_top_path(gf, CHANNEL_NAMES_FILE_NAME, path, sizeof(path)) !=
		    GRAPH_FILES_OK ||
	    !pal_storage_exists(path))
		return;
	char *text;
	size_t len;
	if (graph_files_read(path, HAKKAS_CHANNEL_NAMES_FILE_MAX, &text, &len) != GRAPH_FILES_OK)
		return; /* logged */
	cJSON *root = cJSON_ParseWithLength(text, len);
	free(text);
	const cJSON *list = cJSON_GetObjectItemCaseSensitive(root, "names");
	if (!cJSON_IsArray(list))
		log_warn("%s: not a file of channel names: none is used", path);
	size_t i = 0;
	const cJSON *e;
	cJSON_ArrayForEach(e, list)
	{
		if (!read_entry(names, e))
			log_warn("%s: names[%zu] skipped", path, i);
		i++;
	}
	cJSON_Delete(root);
}

/* The file's text, or NULL without memory. */
static char *serialize(const ChannelNames *names)
{
	cJSON *root = cJSON_CreateObject();
	cJSON *list = cJSON_AddArrayToObject(root, "names");
	bool ok = list != NULL;
	for (size_t i = 0; ok && i < names->count; i++) {
		const ChannelName *n = &names->names[i];
		cJSON *e = cJSON_CreateObject();
		ok = e != NULL && cJSON_AddItemToArray(list, e);
		if (!ok) {
			cJSON_Delete(e);
			break;
		}
		ok = cJSON_AddStringToObject(e, "env", n->env) != NULL &&
		     (n->index == 0 || cJSON_AddNumberToObject(e, "index", n->index) != NULL) &&
		     cJSON_AddStringToObject(e, "name", n->name) != NULL;
	}
	char *text = ok ? cJSON_PrintUnformatted(root) : NULL;
	cJSON_Delete(root);
	return text;
}

enum graph_files_status channel_names_save(const ChannelNames *names, const GraphFiles *gf)
{
	char path[PAL_PATH_MAX];
	if (graph_files_top_path(gf, CHANNEL_NAMES_FILE_NAME, path, sizeof(path)) !=
	    GRAPH_FILES_OK) {
		log_error("cannot save the channel names: the data directory's path is too long");
		return GRAPH_FILES_ERR_INVALID;
	}
	enum pal_err err;
	if (names->count == 0) {
		err = pal_storage_remove(path);
		if (err == PAL_ERR_NOT_FOUND)
			err = PAL_OK;
	} else {
		char *text = serialize(names);
		if (text == NULL) {
			log_error("cannot save the channel names: out of memory");
			return GRAPH_FILES_ERR_NO_MEMORY;
		}
		err = pal_storage_write(path, text, strlen(text));
		free(text);
	}
	if (err == PAL_OK)
		return GRAPH_FILES_OK;
	log_error("cannot save the channel names in %s: %s", path, pal_err_str(err));
	return GRAPH_FILES_ERR_STORAGE;
}
