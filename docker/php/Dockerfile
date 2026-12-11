FROM composer:2 AS composer

FROM php:8.3-fpm-bookworm

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        libicu-dev \
        libzip-dev \
        cron \
        unzip \
    && docker-php-ext-install -j2 \
        pdo_mysql \
        intl \
        zip \
        opcache \
    && rm -rf /var/lib/apt/lists/*

RUN pecl install redis-6.2.0 \
    && docker-php-ext-enable redis

COPY --from=composer /usr/bin/composer /usr/local/bin/composer

WORKDIR /var/www/html
