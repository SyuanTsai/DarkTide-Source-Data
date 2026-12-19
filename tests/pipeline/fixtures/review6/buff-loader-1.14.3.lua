local _create_entry=function(path, optional_default_buff_category)
	local entry_templates = require(path)

	for name, template in upairs(entry_templates) do
		templates[name] = template
		template.name = template.name or name
		template.buff_category = template.buff_category or optional_default_buff_category or buff_categories.generic

		if template.max_stacks and not template.max_stacks_cap then
			template.max_stacks_cap = template.max_stacks
		end
	end
end
