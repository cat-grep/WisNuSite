FROM nginx:1.28-alpine
COPY index.html style.css /usr/share/nginx/html/
COPY app /usr/share/nginx/html/app
COPY boundaries.js /usr/share/nginx/html/
COPY icons.js /usr/share/nginx/html/
COPY print.js /usr/share/nginx/html/
COPY activity.js assistant.js /usr/share/nginx/html/
COPY vendor /usr/share/nginx/html/vendor
COPY nginx.conf /etc/nginx/conf.d/default.conf
